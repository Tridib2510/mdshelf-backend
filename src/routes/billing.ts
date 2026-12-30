import { Hono } from "hono";
import { PLAN } from "../billing/plan.ts";
import { keys } from "../billing/razorpay.ts";
import { checkoutSigned, webhookSigned } from "../billing/signature.ts";
import { env } from "../env.ts";
import { ApiError } from "../errors.ts";
import { requireAuth, type AuthVars } from "../middleware/auth.ts";
import { verifyBody } from "../schemas.ts";
import { grant, markFailed, revoke, startOrder } from "../services/billing.ts";
import { findUser, publicUser } from "../services/users.ts";

export const billing = new Hono<AuthVars>();

/** The plan and its price, for the website to show. Public. */
billing.get("/plan", (c) => c.json({ plan: PLAN, paymentsOn: env.razorpay !== null, testMode: env.razorpay ? !env.razorpay.live : false }));

/** Step one of paying: make an order, and tell the browser what Razorpay Checkout needs to open. */
billing.post("/order", requireAuth, async (c) => {
  const { keyId } = keys();
  const user = await findUser(c.get("userId"));
  if (!user) throw new ApiError(401, "not_signed_in", "Sign in to do that.");
  const order = await startOrder(user);
  return c.json({
    orderId: order.id,
    amount: order.amount,
    currency: order.currency,
    // The key id is public by design: Checkout needs it in the browser. The key secret never leaves this server.
    keyId,
    name: PLAN.name,
    description: PLAN.description,
    prefill: { email: user.email, name: user.name ?? "" },
  }, 201);
});

/** Step two: Checkout has finished in the browser and hands back three values, one of them a signature. */
billing.post("/verify", requireAuth, async (c) => {
  const { keySecret } = keys();
  const parsed = verifyBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw new ApiError(400, "invalid_request", "That payment result was not complete.");
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = parsed.data;
  if (!checkoutSigned(orderId, paymentId, signature, keySecret)) {
    throw new ApiError(400, "bad_signature", "That payment could not be confirmed. If money left your account, it will be matched up shortly; otherwise try again.");
  }
  return c.json({ user: publicUser(await grant(orderId, paymentId, c.get("userId"))) });
});

type Entity = { id?: string; order_id?: string | null; payment_id?: string; status?: string; amount?: number; amount_refunded?: number };
type Webhook = { event?: string; payload?: { payment?: { entity?: Entity }; order?: { entity?: Entity }; refund?: { entity?: Entity } } };

/**
 * Razorpay calls this itself, so a payment is credited even when the browser
 * closed before step two. It carries no sign-in: the signature over the body is
 * what proves who sent it.
 */
billing.post("/webhook", async (c) => {
  const secret = keys().webhookSecret;
  if (!secret) throw new ApiError(503, "payments_off", "The webhook is not set up yet.");
  const raw = await c.req.text();
  if (!webhookSigned(raw, c.req.header("X-Razorpay-Signature") ?? "", secret)) throw new ApiError(400, "bad_signature", "The signature does not match.");

  let hook: Webhook;
  try {
    hook = JSON.parse(raw) as Webhook;
  } catch {
    throw new ApiError(400, "invalid_request", "The body is not JSON.");
  }
  const payment = hook.payload?.payment?.entity;
  const orderId = payment?.order_id ?? hook.payload?.order?.entity?.id;

  switch (hook.event) {
    case "payment.captured":
    case "order.paid":
      if (orderId && payment?.id) {
        // An order we never made (a payment link from the dashboard, say) is not ours to act on, and not an error.
        await grant(orderId, payment.id).catch((e) => {
          if (!(e instanceof ApiError) || e.code !== "order_unknown") throw e;
        });
      }
      break;
    case "payment.failed":
      if (orderId) await markFailed(orderId);
      break;
    case "refund.processed": {
      const paymentId = hook.payload?.refund?.entity?.payment_id ?? payment?.id;
      // Only a refund of the whole payment takes the plan back.
      const whole = payment?.status === "refunded" || (payment?.amount !== undefined && (payment.amount_refunded ?? 0) >= payment.amount);
      if (paymentId && whole) await revoke(paymentId);
      break;
    }
  }
  // Anything else is acknowledged, so that Razorpay does not keep sending it.
  return c.json({ ok: true });
});
