import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env.ts";

/** What the Supabase client keeps between the start of a Google sign-in and its return: the PKCE verifier. */
export type Kept = Record<string, string>;

/**
 * A Supabase client for one request. The server holds no session of its own:
 * tokens go back to the browser, which sends them with each request.
 *
 * Give it `kept` for the Google flow. The client then uses PKCE and stores its
 * verifier there, so the caller can carry it across the redirect in a cookie.
 */
export function supabase(kept?: Kept): SupabaseClient {
  return createClient(env.supabaseUrl, env.supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: kept !== undefined,
      flowType: kept ? "pkce" : "implicit",
      storage: kept && {
        getItem: (key) => kept[key] ?? null,
        setItem: (key, value) => void (kept[key] = value),
        removeItem: (key) => void delete kept[key],
      },
    },
  });
}

/** A client whose single purpose is checking tokens. It caches Supabase's signing keys, so it is shared. */
export const verifier = supabase();
