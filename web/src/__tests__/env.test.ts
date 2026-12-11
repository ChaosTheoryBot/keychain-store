import { afterEach, describe, expect, it } from "vitest";
import {
  getOwnerEmails,
  getPublicSupabaseEnv,
  getSupabaseAnonOrPublishableKey,
} from "@/lib/env";

const KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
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
  delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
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
