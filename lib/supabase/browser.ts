"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseEnv } from "./env";

export function createSupabaseBrowserClient() {
  const env = getSupabaseEnv();
  if (!env) throw new Error("Supabase authentication is not configured.");
  return createBrowserClient(env.url, env.key);
}
