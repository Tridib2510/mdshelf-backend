import { createHmac, timingSafeEqual } from "node:crypto";

const FIVE_MINUTES = 5 * 60;

export type WebhookHeaders = { id?: string; timestamp?: string; signature?: string };

/** Dodo's webhook secret is `whsec_` followed by a base64 signing key. */
function signingKey(secret: string): Buffer | null {
  const raw = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret;
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  return key.length ? key : null;
}

/**
 * Dodo Payments signs webhooks as Standard Webhooks does: HMAC-SHA256, base64,
 * over `{webhook-id}.{webhook-timestamp}.{body}` with the base64-decoded secret.
 * The signature header may hold several `v1,<signature>` values; any one may
 * match. Old timestamps are refused so a captured webhook cannot be replayed.
 */
export function webhookSigned(rawBody: string, headers: WebhookHeaders, secret: string, nowMs: number = Date.now()): boolean {
  const { id, timestamp, signature } = headers;
  if (!secret || !id || !timestamp || !signature) return false;
  if (!/^\d+$/.test(timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > FIVE_MINUTES) return false;
  const key = signingKey(secret);
  if (!key) return false;
  const expected = Buffer.from(createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64"));
  for (const part of signature.split(" ")) {
    const [version, sig] = part.split(",", 2);
    if (version !== "v1" || !sig) continue;
    const got = Buffer.from(sig);
    if (got.length === expected.length && timingSafeEqual(got, expected)) return true;
  }
  return false;
}

/** For tests, and for nothing else here. */
export const signWebhook = (id: string, timestamp: string, body: string, secret: string): string => {
  const key = signingKey(secret);
  if (!key) throw new Error("The webhook secret is not valid base64.");
  return `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64")}`;
};
