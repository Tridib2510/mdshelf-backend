/** An error that is safe to show to the person using the site. */
export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500 | 502 | 503,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const errorBody = (e: ApiError) => ({ error: { code: e.code, message: e.message } });

type AuthFailure = { code?: string; status?: number; message?: string };

/** Supabase's sign-in errors, in the site's own words. Anything unknown becomes a plain 502 without Supabase's text. */
export function fromSupabase(e: AuthFailure): ApiError {
  switch (e.code) {
    case "invalid_credentials":
      return new ApiError(401, "wrong_credentials", "That email and password do not match an account.");
    case "email_not_confirmed":
      return new ApiError(403, "email_not_confirmed", "Confirm your email address first: open the link we sent you.");
    case "user_already_exists":
    case "email_exists":
      return new ApiError(409, "email_taken", "There is already an account with that email address. Sign in instead.");
    case "weak_password":
      return new ApiError(422, "weak_password", "That password is too easy to guess. Use a longer one.");
    case "email_address_invalid":
    case "validation_failed":
      return new ApiError(422, "invalid_email", "That email address was not accepted. Check it and try again.");
    case "signup_disabled":
    case "email_provider_disabled":
      return new ApiError(403, "signup_disabled", "New accounts cannot be made right now.");
    case "user_banned":
      return new ApiError(403, "account_blocked", "This account has been blocked.");
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
      return new ApiError(429, "too_many_attempts", "Too many attempts. Wait a minute and try again.");
    case "refresh_token_not_found":
    case "refresh_token_already_used":
    case "session_not_found":
    case "session_expired":
    case "bad_jwt":
      return new ApiError(401, "session_ended", "You have been signed out. Sign in again.");
  }
  if (e.status === 429) return new ApiError(429, "too_many_attempts", "Too many attempts. Wait a minute and try again.");
  return new ApiError(502, "auth_unavailable", "Signing in is not working right now. Try again in a moment.");
}
