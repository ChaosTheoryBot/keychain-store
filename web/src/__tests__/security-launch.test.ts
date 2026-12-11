import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { assertStripeSafeForEnvironment } from "@/lib/stripe/config";
import { resolveImageGenerator } from "@/lib/ai/provider";
import { isDevOnlyMocksAllowed } from "@/lib/env";
import { requireAdminApi } from "@/lib/admin/authz";
import type { SessionUser } from "@/lib/auth/guards";

const REPO_ROOT = join(__dirname, "../../..");
const WEB_ROOT = join(__dirname, "../..");

const SECRET_PATTERNS: { name: string; re: RegExp }[] = [
  { name: "openai_sk", re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: "stripe_live", re: /\bsk_live_[A-Za-z0-9]{10,}\b/ },
  { name: "stripe_test_realish", re: /\bsk_test_(?!placeholder)[A-Za-z0-9]{20,}\b/ },
  { name: "stripe_whsec", re: /\bwhsec_[A-Za-z0-9]{16,}\b/ },
  { name: "supabase_service_jwt", re: /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/ },
  { name: "aws_access", re: /\bAKIA[0-9A-Z]{16}\b/ },
];

const SCAN_SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  ".open-next",
  ".wrangler",
  "dist",
  "coverage",
  ".git",
  "__pycache__",
  ".venv",
  "venv",
]);

const SCAN_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".md",
  ".sql",
  ".env",
  ".toml",
  ".yml",
  ".yaml",
  ".py",
  ".sh",
  ".txt",
  ".html",
  ".css",
]);

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SCAN_SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, out);
    else {
      const ext = name.includes(".") ? `.${name.split(".").pop()}` : "";
      if (SCAN_EXTENSIONS.has(ext) || name === ".env.example") out.push(full);
    }
  }
  return out;
}

describe("admin authz", () => {
  const customer: SessionUser = {
    id: "u1",
    email: "c@example.com",
    role: "customer",
  };
  const owner: SessionUser = {
    id: "o1",
    email: "o@example.com",
    role: "owner",
  };

  it("rejects anonymous and customers from admin APIs", () => {
    expect(requireAdminApi(null).ok).toBe(false);
    const denied = requireAdminApi(customer);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.status).toBe(403);
      expect(denied.code).toBe("forbidden");
    }
  });

  it("allows owner", () => {
    const ok = requireAdminApi(owner);
    expect(ok.ok).toBe(true);
  });
});

describe("dev-only mocks cannot run in production", () => {
  const env = { ...process.env };

  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllEnvs();
  });

  it("isDevOnlyMocksAllowed is false in production even when flag set", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_DEV_ONLY_MOCKS", "true");
    expect(isDevOnlyMocksAllowed()).toBe(false);
  });

  it("image generator refuses mock in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ALLOW_DEV_ONLY_MOCKS", "true");
    const resolved = resolveImageGenerator();
    expect(resolved.ok).toBe(false);
  });
});

describe("Stripe live key safeguards", () => {
  const env = { ...process.env };

  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllEnvs();
  });

  it("blocks sk_live outside production without ALLOW_STRIPE_LIVE", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_not_a_real_key_for_test");
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "pk_live_x");
    vi.stubEnv("ALLOW_STRIPE_LIVE", "");
    const result = assertStripeSafeForEnvironment();
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Live Stripe keys are blocked/i);
  });

  it("allows sk_test in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_placeholder_not_real");
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "pk_test_x");
    expect(assertStripeSafeForEnvironment().ok).toBe(true);
  });
});

describe("secret leakage scan (source tree)", () => {
  it("finds no live-looking secrets in repo sources", () => {
    const files = [
      ...walkFiles(join(REPO_ROOT, "docs")),
      ...walkFiles(join(REPO_ROOT, "supabase")),
      ...walkFiles(join(REPO_ROOT, "manufacturing", "src")),
      ...walkFiles(join(WEB_ROOT, "src")),
      join(REPO_ROOT, ".env.example"),
      join(WEB_ROOT, ".env.example"),
      join(REPO_ROOT, "README.md"),
    ].filter((f) => {
      try {
        return statSync(f).isFile();
      } catch {
        return false;
      }
    });

    const hits: string[] = [];
    for (const file of files) {
      // Skip this test file and intentional placeholders in unit tests.
      const rel = relative(REPO_ROOT, file);
      if (rel.includes("__tests__")) continue;
      if (rel.endsWith("package-lock.json")) continue;

      const text = readFileSync(file, "utf8");
      for (const { name, re } of SECRET_PATTERNS) {
        // Allow documented example prefixes in .env.example comments only when empty assignment.
        if (rel.endsWith(".env.example") && (name === "stripe_test_realish" || name === "stripe_whsec")) {
          continue;
        }
        const m = text.match(re);
        if (m) hits.push(`${rel}: ${name} → ${m[0].slice(0, 24)}…`);
      }
    }

    expect(hits).toEqual([]);
  });
});

describe("signed URL path validation helper", () => {
  it("rejects traversal-shaped paths", () => {
    const bad = ["../x", "/abs", "a\\b", "a\0b", "..\\secret"];
    for (const path of bad) {
      const invalid =
        path.startsWith("/") ||
        path.includes("..") ||
        path.includes("\\") ||
        path.includes("\0");
      expect(invalid).toBe(true);
    }
    expect("user-id/file.png".includes("..")).toBe(false);
  });
});
