import { Hono } from "hono";
import { keys } from "../billing/dodo.ts";
import { PLAN } from "../billing/plan.ts";
import { webhookSigned } from "../billing/signature.ts";
import { env } from "../env.ts";
import { ApiError } from "../errors.ts";
import { requireAuth, type AuthVars } from "../middleware/auth.ts";
import { verifyBody } from "../schemas.ts";
import { grant, grantByPayment, markFailed, revoke, startOrder } from "../services/billing.ts";
import { findUser, publicUser } from "../services/users.ts";

export const billing = new Hono<AuthVars>();

/** The plan and its price, for the website to show. Public. */
billing.get("/plan", (c) => c.json({ plan: PLAN, paymentsOn: env.dodo !== null, testMode: env.dodo ? !env.dodo.live : false }));

/** Step one of paying: make a checkout session, and tell the browser where to send the person to pay. */
billing.post("/order", requireAuth, async (c) => {
  const user = await findUser(c.get("userId"));
  if (!user) throw new ApiError(401, "not_signed_in", "Sign in to do that.");
  const { payment, sessionId, checkoutUrl } = await startOrder(user);
  return c.json({
    orderId: payment.id,
    sessionId,
    checkoutUrl,
    amount: payment.amount,
    currency: payment.currency,
    name: PLAN.name,
    description: PLAN.description,
  }, 201);
});

/** Step two: Dodo sent the browser back with payment_id; ask Dodo whether it settled and give the plan. */
billing.post("/verify", requireAuth, async (c) => {
  const parsed = verifyBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, "invalid_request", "That payment result was not complete.");
  return c.json({ user: publicUser(await grantByPayment(parsed.data.payment_id, c.get("userId"))) });
});

type Webhook = {
  type?: string;
  data?: {
    payment_id?: string;
    checkout_session_id?: string | null;
  };
};

/**
 * Dodo Payments calls this itself, so a payment is credited even when the
 * browser closed before step two. It carries no sign-in: the Standard Webhooks
 * signature over the body is what proves who sent it.
 */
billing.post("/webhook", async (c) => {
  const secret = keys().webhookKey;
  if (!secret) throw new ApiError(503, "payments_off", "The webhook is not set up yet.");
  const raw = await c.req.text();
  const ok = webhookSigned(
    raw,
    {
      id: c.req.header("webhook-id"),
      timestamp: c.req.header("webhook-timestamp"),
      signature: c.req.header("webhook-signature"),
    },
    secret,
  );
  if (!ok) throw new ApiError(400, "bad_signature", "The signature does not match.");

  let hook: Webhook;
  try {
    hook = JSON.parse(raw) as Webhook;
  } catch {
    throw new ApiError(400, "invalid_request", "The body is not JSON.");
  }
  const data = hook.data;

  switch (hook.type) {
    case "payment.succeeded":
      if (data?.payment_id && data.checkout_session_id) {
        // A payment from a session we never made (a static payment link, say) is not ours to act on, and not an error.
        await grant(data.checkout_session_id, data.payment_id).catch((e) => {
          if (e instanceof ApiError && (e.code === "order_unknown" || e.code === "payment_refunded")) return;
          throw e;
        });
      }
      break;
    case "payment.failed":
    case "payment.cancelled":
      if (data?.checkout_session_id) await markFailed(data.checkout_session_id);
      break;
    case "refund.succeeded":
      if (data?.payment_id) await revoke(data.payment_id);
      break;
  }
  // Anything else is acknowledged, so that Dodo Payments does not keep sending it.
  return c.json({ ok: true });
});
