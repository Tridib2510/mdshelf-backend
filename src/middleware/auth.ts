import { createMiddleware } from "hono/factory";
import { bearer } from "../bearer.ts";
import { ApiError } from "../errors.ts";
import { verifier } from "../supabase.ts";

export type AuthVars = { Variables: { userId: string; token: string } };

const signedOut = () => new ApiError(401, "not_signed_in", "Sign in to do that.");

/**
 * Lets a request through only with a valid Supabase access token, and puts the
 * user's id on the context. The token's signature and expiry are checked
 * against Supabase's published keys (or by asking Supabase, for projects that
 * still sign with a shared secret).
 */
export const requireAuth = createMiddleware<AuthVars>(async (c, next) => {
  const token = bearer(c.req.header("Authorization"));
  if (!token) throw signedOut();
  const { data, error } = await verifier.auth.getClaims(token);
  const id = data?.claims.sub;
  if (error || !id) throw signedOut();
  c.set("userId", id);
  c.set("token", token);
  await next();
});
