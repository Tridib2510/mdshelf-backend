import type { Session, User as AuthUser } from "@supabase/supabase-js";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { z } from "zod";
import { env } from "../env.ts";
import { ApiError, fromSupabase } from "../errors.ts";
import { requireAuth, type AuthVars } from "../middleware/auth.ts";
import { loginBody, refreshBody, signupBody } from "../schemas.ts";
import { findUser, publicUser, upsertFromAuth } from "../services/users.ts";
import { supabase, type Kept } from "../supabase.ts";

/** Where the website receives tokens: after Google, and after the link in a confirmation email. */
const SITE_CALLBACK = `${env.frontendUrl}/auth/callback/`;
/** Carries the PKCE verifier from the start of a Google sign-in to its return. */
const OAUTH_COOKIE = "mdshelf_oauth";
const cookieOptions = { path: "/auth", httpOnly: true, sameSite: "Lax", secure: env.publicUrl.startsWith("https://") } as const;

async function body<S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, "invalid_request", parsed.error.issues[0]?.message ?? "That request was not understood.");
  return parsed.data;
}

async function signedIn(session: Session, auth: AuthUser) {
  return {
    user: publicUser(await upsertFromAuth(auth)),
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    /** Seconds since 1970, when the access token stops working. */
    expiresAt: session.expires_at ?? null,
  };
}

export const auth = new Hono<AuthVars>();

auth.post("/signup", async (c) => {
  const { email, password, name } = await body(c, signupBody);
  const { data, error } = await supabase().auth.signUp({
    email,
    password,
    options: { emailRedirectTo: SITE_CALLBACK, data: name ? { full_name: name } : undefined },
  });
  if (error) throw fromSupabase(error);
  // With "Confirm email" on in Supabase there is no session until the link in the email is opened.
  if (!data.session || !data.user) return c.json({ needsEmailConfirmation: true as const }, 202);
  return c.json(await signedIn(data.session, data.user), 201);
});

auth.post("/login", async (c) => {
  const { email, password } = await body(c, loginBody);
  const { data, error } = await supabase().auth.signInWithPassword({ email, password });
  if (error) throw fromSupabase(error);
  return c.json(await signedIn(data.session, data.user));
});

auth.post("/refresh", async (c) => {
  const { refreshToken } = await body(c, refreshBody);
  const { data, error } = await supabase().auth.refreshSession({ refresh_token: refreshToken });
  if (error || !data.session || !data.user) throw fromSupabase(error ?? { code: "session_not_found" });
  return c.json(await signedIn(data.session, data.user));
});

/** Start Google sign-in. This is a link people follow, not a request the site makes. */
auth.get("/google", async (c) => {
  const kept: Kept = {};
  const { data, error } = await supabase(kept).auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${env.publicUrl}/auth/callback`, skipBrowserRedirect: true },
  });
  if (error || !data.url) return c.redirect(`${env.frontendUrl}/login/?error=google`);
  setCookie(c, OAUTH_COOKIE, Buffer.from(JSON.stringify(kept)).toString("base64url"), { ...cookieOptions, maxAge: 600 });
  return c.redirect(data.url);
});

/** Google sign-in returns here with a code, which is exchanged for a session and handed to the website in the URL fragment. */
auth.get("/callback", async (c) => {
  const failed = () => c.redirect(`${env.frontendUrl}/login/?error=google`);
  const code = c.req.query("code");
  const cookie = getCookie(c, OAUTH_COOKIE);
  deleteCookie(c, OAUTH_COOKIE, cookieOptions);
  if (!code || !cookie) return failed();

  let kept: Kept;
  try {
    kept = JSON.parse(Buffer.from(cookie, "base64url").toString("utf8")) as Kept;
  } catch {
    return failed();
  }
  const { data, error } = await supabase(kept).auth.exchangeCodeForSession(code);
  if (error || !data.session || !data.user) return failed();
  await upsertFromAuth(data.user);

  // A fragment is never sent to a server or kept in its logs, and the page removes it at once.
  const fragment = new URLSearchParams({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    expires_at: String(data.session.expires_at ?? ""),
  });
  return c.redirect(`${SITE_CALLBACK}#${fragment}`);
});

auth.post("/logout", requireAuth, async (c) => {
  // Ends this session only; the same person on another device stays signed in.
  const { error } = await supabase().auth.admin.signOut(c.get("token"), "local");
  // The browser forgets its tokens whatever happens here, so a session that is already gone is not a failure.
  if (error && error.status !== 401 && error.status !== 403 && error.status !== 404) throw fromSupabase(error);
  return c.body(null, 204);
});

auth.get("/me", requireAuth, async (c) => {
  let user = await findUser(c.get("userId"));
  if (!user) {
    // Their first request came straight from a confirmation email, so no sign-in has made the row yet.
    const { data, error } = await supabase().auth.getUser(c.get("token"));
    if (error || !data.user) throw new ApiError(401, "not_signed_in", "Sign in to do that.");
    user = await upsertFromAuth(data.user);
  }
  return c.json({ user: publicUser(user) });
});
