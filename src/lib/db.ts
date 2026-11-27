import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { config, hasSupabase } from "./config";

let sb: SupabaseClient | null = null;

/** Server-only Supabase client (service role). Returns null when not configured. */
export function supabase(): SupabaseClient | null {
  if (!hasSupabase()) return null;
  sb ??= createClient(config.supabaseUrl, config.supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return sb;
}
