import { randomUUID } from "node:crypto";
import {
  createCheckoutSession,
  fetchPayment,
  keys,
  planProductId,
  type DodoPayment,
} from "../billing/dodo.ts";
import { PLAN } from "../billing/plan.ts";
import { db } from "../db.ts";
import { ApiError } from "../errors.ts";
import type { Payment, User } from "../generated/prisma/client.ts";
import { isPaid } from "../plan.ts";

type Ours = Payment & { user: User };

const orderUnknown = () => new ApiError(404, "order_unknown", "That payment does not belong to this account.");

/**
 * Make a Dodo Payments checkout session for the plan and remember that it is
 * this person's. Dodo sends the browser to checkout_url, then back to
 * return_url with ?payment_id=... when it is done.
 */
export async function startOrder(user: User): Promise<{ payment: Payment; sessionId: string; checkoutUrl: string }> {
  if (isPaid(user)) throw new ApiError(409, "already_paid", "This account already has the plan.");
  const productId = await planProductId();
  const { returnUrl } = keys();
  const id = randomUUID();
  const session = await createCheckoutSession({
    product_cart: [{ product_id: productId, quantity: 1 }],
    customer: { email: user.email, ...(user.name ? { name: user.name } : {}) },
    return_url: returnUrl,
    cancel_url: returnUrl,
    metadata: { orderId: id, userId: user.id, plan: PLAN.id },
    // The plan is given for any payment that settles this session, whatever its amount
    // (see applyGrant), so nobody may type in a discount code that lowers it.
    feature_flags: { allow_discount_code: false },
  });
  if (!session.checkout_url) {
    console.error("Dodo Payments made a checkout session without a checkout_url:", session.session_id);
    throw new ApiError(502, "payments_unavailable", "The payment service refused that. Try again in a moment.");
  }
  const payment = await db.payment.create({
    data: { id, userId: user.id, dodoSessionId: session.session_id, amount: PLAN.amount, currency: PLAN.currency },
  });
  return { payment, sessionId: session.session_id, checkoutUrl: session.checkout_url };
}

/**
 * Give the plan for a payment Dodo confirms settled for one of our sessions.
 * Dodo is asked directly: what the browser or a webhook says about the status
 * is not trusted on its own. Dodo is the merchant of record, so taxes,
 * currency conversion and discounts can make total_amount differ from PLAN;
 * matching the checkout session we made is what proves it is for the plan.
 */
async function applyGrant(ours: Ours, payment: DodoPayment): Promise<User> {
  if (ours.status === "PAID") return ours.user;
  if (ours.status === "REFUNDED") throw new ApiError(422, "payment_refunded", "That payment was refunded.");
  if (payment.checkout_session_id !== ours.dodoSessionId) throw orderUnknown();
  if (payment.status === "processing") {
    throw new ApiError(422, "payment_pending", "That payment is still being processed. The plan will appear here as soon as it clears.");
  }
  if (payment.status !== "succeeded") {
    throw new ApiError(422, "payment_incomplete", "That payment did not go through. Nothing was charged for the plan; try again.");
  }
  if (payment.refund_status === "full") {
    await db.payment.update({ where: { id: ours.id }, data: { status: "REFUNDED", dodoPaymentId: payment.payment_id } });
    throw new ApiError(422, "payment_refunded", "That payment was refunded.");
  }
  const [, user] = await db.$transaction([
    db.payment.update({ where: { id: ours.id }, data: { status: "PAID", dodoPaymentId: payment.payment_id, paidAt: new Date() } }),
    // Paid once and for good: PAID with no expiry.
    db.user.update({ where: { id: ours.userId }, data: { plan: "PAID", planExpiresAt: null } }),
  ]);
  return user;
}

/**
 * Give the plan for a checkout session of ours. Called by the webhook, which
 * gets the session id in the event; a payment that did not start from a
 * session we stored is not ours to act on.
 */
export async function grant(sessionId: string, paymentId: string, ownerId?: string): Promise<User> {
  const ours = await db.payment.findUnique({ where: { dodoSessionId: sessionId }, include: { user: true } });
  if (!ours || (ownerId && ours.userId !== ownerId)) throw orderUnknown();
  if (ours.status === "PAID") return ours.user;
  const payment = await fetchPayment(paymentId);
  if (payment.checkout_session_id !== ours.dodoSessionId) throw orderUnknown();
  return applyGrant(ours, payment);
}

/** Called by /billing/verify with the payment_id Dodo added to the return URL. */
export async function grantByPayment(paymentId: string, ownerId: string): Promise<User> {
  const known = await db.payment.findUnique({ where: { dodoPaymentId: paymentId }, include: { user: true } });
  if (known) {
    if (known.userId !== ownerId) throw orderUnknown();
    if (known.status === "PAID") return known.user;
    if (known.status === "REFUNDED") throw new ApiError(422, "payment_refunded", "That payment was refunded.");
  }
  let payment: DodoPayment;
  try {
    payment = await fetchPayment(paymentId);
  } catch (e) {
    if (e instanceof ApiError && e.code === "not_found") throw orderUnknown();
    throw e;
  }
  const sessionId = payment.checkout_session_id;
  const ours = sessionId ? await db.payment.findUnique({ where: { dodoSessionId: sessionId }, include: { user: true } }) : null;
  if (!ours || ours.userId !== ownerId) throw orderUnknown();
  return applyGrant(ours, payment);
}

/** A payment attempt failed or was cancelled. An order that was paid by another attempt stays paid. */
export async function markFailed(sessionId: string) {
  await db.payment.updateMany({ where: { dodoSessionId: sessionId, status: "CREATED" }, data: { status: "FAILED" } });
}

/** The money went back, so the plan does too, unless another payment of theirs still stands. */
export async function revoke(paymentId: string) {
  let payment: DodoPayment;
  try {
    payment = await fetchPayment(paymentId);
  } catch (e) {
    if (e instanceof ApiError && e.code === "not_found") return;
    throw e;
  }
  // Only a full refund takes the plan back; a partial one leaves it.
  if (payment.refund_status !== "full") return;
  const ours = await db.payment.findFirst({
    where: {
      OR: [
        { dodoPaymentId: paymentId },
        ...(payment.checkout_session_id ? [{ dodoSessionId: payment.checkout_session_id }] : []),
      ],
    },
  });
  if (!ours || ours.status === "REFUNDED") return;
  await db.$transaction(async (tx) => {
    await tx.payment.update({ where: { id: ours.id }, data: { status: "REFUNDED", dodoPaymentId: paymentId } });
    if (ours.status === "PAID") {
      const stillPaid = await tx.payment.count({ where: { userId: ours.userId, status: "PAID" } });
      if (stillPaid === 0) await tx.user.update({ where: { id: ours.userId }, data: { plan: "FREE", planExpiresAt: null } });
    }
  });
}
