import { afterEach, describe, expect, it } from "vitest";
import {
  getConfiguredSiteUrl,
  getOwnerEmails,
  getPublicSupabaseEnv,
  getSupabaseAnonOrPublishableKey,
  normalizeSupabaseKey,
  normalizeSupabaseUrl,
  resolveSiteOrigin,
} from "@/lib/env";
import {
  PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  PUBLIC_SUPABASE_URL,
} from "@/config/supabase-public";

const KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SITE_URL",
  "SITE_URL",
  "OWNER_EMAILS",
] as const;

const saved: Partial<Record<(typeof KEYS)[number], string | undefined>> = {};

function rememberEnv() {
  for (const key of KEYS) {
    saved[key] = process.env[key];
  }
}

function restoreEnv() {
  for (const key of KEYS) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function clearSupabaseEnv() {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  delete process.env.SUPABASE_PUBLISHABLE_KEY;
}

describe("normalizeSupabaseUrl", () => {
  it("accepts project HTTPS origins", () => {
    expect(normalizeSupabaseUrl("https://abc.supabase.co")).toBe(
      "https://abc.supabase.co",
    );
    expect(normalizeSupabaseUrl("https://abc.supabase.co/auth/v1")).toBe(
      "https://abc.supabase.co",
    );
  });

  it("rejects placeholders and non-supabase hosts", () => {
    expect(normalizeSupabaseUrl("https://example.supabase.co")).toBeNull();
    expect(normalizeSupabaseUrl("http://abc.supabase.co")).toBeNull();
    expect(normalizeSupabaseUrl("https://evil.example")).toBeNull();
    expect(normalizeSupabaseUrl("not-a-url")).toBeNull();
  });
});

describe("normalizeSupabaseKey", () => {
  it("accepts publishable and JWT keys", () => {
    expect(
      normalizeSupabaseKey("sb_publishable_hoGYTXv2RHF35mwjS2df7g_GzeK96Mh"),
    ).toBe("sb_publishable_hoGYTXv2RHF35mwjS2df7g_GzeK96Mh");
    expect(
      normalizeSupabaseKey(
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSJ9.sig",
      ),
    ).toMatch(/^eyJ/);
  });

  it("rejects placeholders", () => {
    expect(normalizeSupabaseKey("your-anon-key")).toBeNull();
    expect(normalizeSupabaseKey("https://abc.supabase.co")).toBeNull();
    expect(normalizeSupabaseKey("short")).toBeNull();
  });
});

describe("getSupabaseAnonOrPublishableKey", () => {
  rememberEnv();
  afterEach(() => {
    restoreEnv();
  });

  it("falls back to committed public key when unset", () => {
    clearSupabaseEnv();
    expect(getSupabaseAnonOrPublishableKey()).toBe(
      PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    );
  });

  it("accepts NEXT_PUBLIC_SUPABASE_ANON_KEY", () => {
    clearSupabaseEnv();
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
      "  eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anon.test.sig  ";
    expect(getSupabaseAnonOrPublishableKey()).toBe(
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anon.test.sig",
    );
  });

  it("accepts NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", () => {
    clearSupabaseEnv();
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
      "sb_publishable_aaaaaaaaaaaaaaaaaaaa";
    expect(getSupabaseAnonOrPublishableKey()).toBe(
      "sb_publishable_aaaaaaaaaaaaaaaaaaaa",
    );
  });

  it("accepts server-runtime SUPABASE_PUBLISHABLE_KEY alias", () => {
    clearSupabaseEnv();
    process.env.SUPABASE_PUBLISHABLE_KEY =
      "sb_publishable_runtime_key_value_xx";
    expect(getSupabaseAnonOrPublishableKey()).toBe(
      "sb_publishable_runtime_key_value_xx",
    );
  });

  it("prefers ANON_KEY when both are set", () => {
    clearSupabaseEnv();
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anon.wins.sig";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
      "sb_publishable_pub_ignored_xxxxx";
    expect(getSupabaseAnonOrPublishableKey()).toBe(
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anon.wins.sig",
    );
  });

  it("ignores invalid runtime key and uses public default", () => {
    clearSupabaseEnv();
    process.env.SUPABASE_PUBLISHABLE_KEY = "placeholder-key";
    expect(getSupabaseAnonOrPublishableKey()).toBe(
      PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    );
  });
});

describe("getPublicSupabaseEnv", () => {
  rememberEnv();
  afterEach(() => {
    restoreEnv();
  });

  it("is configured from committed public defaults when env is empty", () => {
    clearSupabaseEnv();
    const env = getPublicSupabaseEnv();
    expect(env.url).toBe(PUBLIC_SUPABASE_URL);
    expect(env.anonKey).toBe(PUBLIC_SUPABASE_PUBLISHABLE_KEY);
    expect(env.configured).toBe(true);
  });

  it("is configured with URL + publishable key only", () => {
    clearSupabaseEnv();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example-proj.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
      "sb_publishable_example_key_xxxx";
    const env = getPublicSupabaseEnv();
    expect(env.configured).toBe(true);
    expect(env.url).toBe("https://example-proj.supabase.co");
    expect(env.anonKey).toBe("sb_publishable_example_key_xxxx");
  });

  it("is configured with URL + anon key", () => {
    clearSupabaseEnv();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example-proj.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.legacy.anon.sig";
    expect(getPublicSupabaseEnv().configured).toBe(true);
  });

  it("is configured with runtime SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY", () => {
    clearSupabaseEnv();
    process.env.SUPABASE_URL = "https://runtime.supabase.co";
    process.env.SUPABASE_PUBLISHABLE_KEY =
      "sb_publishable_runtime_key_value_xx";
    const env = getPublicSupabaseEnv();
    expect(env.configured).toBe(true);
    expect(env.url).toBe("https://runtime.supabase.co");
    expect(env.anonKey).toBe("sb_publishable_runtime_key_value_xx");
  });

  it("ignores invalid SUPABASE_URL and falls back to public default", () => {
    clearSupabaseEnv();
    process.env.SUPABASE_URL = "https://placeholder.example/todo";
    const env = getPublicSupabaseEnv();
    expect(env.url).toBe(PUBLIC_SUPABASE_URL);
    expect(env.configured).toBe(true);
  });
});

describe("resolveSiteOrigin", () => {
  rememberEnv();
  afterEach(() => {
    restoreEnv();
  });

  it("prefers configured SITE_URL over Origin header", () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    process.env.SITE_URL = "https://preview.example/";
    expect(resolveSiteOrigin("https://other.example")).toBe(
      "https://preview.example",
    );
    expect(getConfiguredSiteUrl()).toBe("https://preview.example/");
  });

  it("strips wrapping quotes from SITE_URL", () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    process.env.SITE_URL = '"https://custom-keyworks.apps.grok.bot"';
    expect(resolveSiteOrigin(null)).toBe(
      "https://custom-keyworks.apps.grok.bot",
    );
  });

  it("uses Origin in development when SITE_URL is unset", () => {
    const prev = process.env.NODE_ENV;
    // Vitest allows mutating NODE_ENV at runtime; typings mark it read-only.
    (process.env as { NODE_ENV?: string }).NODE_ENV = "development";
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.SITE_URL;
    expect(resolveSiteOrigin("https://live.example")).toBe(
      "https://live.example",
    );
    (process.env as { NODE_ENV?: string }).NODE_ENV = prev;
  });

  it("ignores Origin in production and uses the app host fallback", () => {
    const prev = process.env.NODE_ENV;
    (process.env as { NODE_ENV?: string }).NODE_ENV = "production";
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.SITE_URL;
    expect(resolveSiteOrigin("https://evil.example")).toBe(
      "https://custom-keyworks.apps.grok.bot",
    );
    (process.env as { NODE_ENV?: string }).NODE_ENV = prev;
  });

  it("falls back to localhost in development when nothing is set", () => {
    const prev = process.env.NODE_ENV;
    (process.env as { NODE_ENV?: string }).NODE_ENV = "development";
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.SITE_URL;
    expect(resolveSiteOrigin(null)).toBe("http://localhost:3000");
    (process.env as { NODE_ENV?: string }).NODE_ENV = prev;
  });
});

describe("getOwnerEmails", () => {
  rememberEnv();
  afterEach(() => {
    restoreEnv();
  });

  it("parses comma-separated emails", () => {
    process.env.OWNER_EMAILS = " Owner@Example.com , other@x.com ";
    expect(getOwnerEmails()).toEqual(["owner@example.com", "other@x.com"]);
  });
});
