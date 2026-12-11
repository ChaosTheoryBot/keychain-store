import { afterEach, describe, expect, it } from "vitest";
import {
  getConfiguredSiteUrl,
  getOwnerEmails,
  getPublicSupabaseEnv,
  getSupabaseAnonOrPublishableKey,
  resolveSiteOrigin,
} from "@/lib/env";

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

describe("getSupabaseAnonOrPublishableKey", () => {
  rememberEnv();
  afterEach(() => {
    restoreEnv();
  });

  it("returns null when neither key is set", () => {
    clearSupabaseEnv();
    expect(getSupabaseAnonOrPublishableKey()).toBeNull();
  });

  it("accepts NEXT_PUBLIC_SUPABASE_ANON_KEY", () => {
    clearSupabaseEnv();
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "  anon-test-key  ";
    expect(getSupabaseAnonOrPublishableKey()).toBe("anon-test-key");
  });

  it("accepts NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", () => {
    clearSupabaseEnv();
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "pub-test-key";
    expect(getSupabaseAnonOrPublishableKey()).toBe("pub-test-key");
  });

  it("accepts server-runtime SUPABASE_PUBLISHABLE_KEY alias", () => {
    clearSupabaseEnv();
    process.env.SUPABASE_PUBLISHABLE_KEY = "runtime-pub";
    expect(getSupabaseAnonOrPublishableKey()).toBe("runtime-pub");
  });

  it("prefers ANON_KEY when both are set", () => {
    clearSupabaseEnv();
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-wins";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "pub-ignored";
    expect(getSupabaseAnonOrPublishableKey()).toBe("anon-wins");
  });
});

describe("getPublicSupabaseEnv", () => {
  rememberEnv();
  afterEach(() => {
    restoreEnv();
  });

  it("is not configured without URL", () => {
    clearSupabaseEnv();
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "pub-only";
    const env = getPublicSupabaseEnv();
    expect(env.url).toBeNull();
    expect(env.anonKey).toBe("pub-only");
    expect(env.configured).toBe(false);
  });

  it("is configured with URL + publishable key only", () => {
    clearSupabaseEnv();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_example";
    const env = getPublicSupabaseEnv();
    expect(env.configured).toBe(true);
    expect(env.url).toBe("https://example.supabase.co");
    expect(env.anonKey).toBe("sb_publishable_example");
  });

  it("is configured with URL + anon key", () => {
    clearSupabaseEnv();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "legacy-anon";
    expect(getPublicSupabaseEnv().configured).toBe(true);
  });

  it("is configured with runtime SUPABASE_URL + SUPABASE_PUBLISHABLE_KEY", () => {
    clearSupabaseEnv();
    process.env.SUPABASE_URL = "https://runtime.supabase.co";
    process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_runtime";
    const env = getPublicSupabaseEnv();
    expect(env.configured).toBe(true);
    expect(env.url).toBe("https://runtime.supabase.co");
    expect(env.anonKey).toBe("sb_publishable_runtime");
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

  it("uses Origin when SITE_URL is unset", () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.SITE_URL;
    expect(resolveSiteOrigin("https://live.example")).toBe(
      "https://live.example",
    );
  });

  it("falls back to localhost when nothing is set", () => {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.SITE_URL;
    expect(resolveSiteOrigin(null)).toBe("http://localhost:3000");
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
