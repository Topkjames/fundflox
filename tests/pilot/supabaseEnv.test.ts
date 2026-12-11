import { afterEach, describe, expect, it, vi } from "vitest";
import { getSupabaseEnv } from "../../lib/supabase/env";

describe("Supabase environment config", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("accepts a publishable key and prefers it to the legacy anon key", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "legacy-anon-key");

    expect(getSupabaseEnv()).toEqual({
      url: "https://project.supabase.co",
      key: "sb_publishable_test",
    });
  });

  it("continues to accept the legacy anon key", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "legacy-anon-key");

    expect(getSupabaseEnv()).toEqual({
      url: "https://project.supabase.co",
      key: "legacy-anon-key",
    });
  });
});
