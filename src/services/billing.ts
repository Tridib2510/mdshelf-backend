import { PLAN } from "../billing/plan.ts";
import { capturePayment, createOrder, fetchPayment, type RzpPayment } from "../billing/razorpay.ts";
import { db } from "../db.ts";
import { ApiError } from "../errors.ts";
import type { User } from "../generated/prisma/client.ts";
import { isPaid } from "../plan.ts";

/** Make a Razorpay order for the plan and remember that it is this person's. */
export async function startOrder(user: User) {
  if (isPaid(user)) throw new ApiError(409, "already_paid", "This account already has the plan.");
  const order = await createOrder({
    amount: PLAN.amount,
    currency: PLAN.currency,
    // Shown in the Razorpay dashboard; at most 40 characters.
    receipt: `mdshelf-${Date.now().toString(36)}-${user.id.slice(0, 8)}`,
    notes: { userId: user.id, plan: PLAN.id },
  });
  await db.payment.create({ data: { userId: user.id, razorpayOrderId: order.id, amount: order.amount, currency: order.currency } });
  return order;
}

/**
 * Decide whether a Razorpay payment really pays for one of our orders, taking
 * the money if the bank has only set it aside. Razorpay is asked directly: what
 * the browser or a webhook says about the amount or the status is not used.
 */
async function settled(orderId: string, paymentId: string): Promise<RzpPayment | null> {
  let payment = await fetchPayment(paymentId);
  if (payment.order_id !== orderId) return null;
  if (payment.status === "authorized") payment = await capturePayment(paymentId, payment.amount, payment.currency);
  return payment.status === "captured" ? payment : null;
}

/**
 * Give the plan for a paid order. Called after Checkout and again by the
 * webhook, in either order and any number of times: the plan is given once.
 * `ownerId` is passed when a person is asking, so that nobody can claim another's order.
 */
export async function grant(orderId: string, paymentId: string, ownerId?: string): Promise<User> {
  const ours = await db.payment.findUnique({ where: { razorpayOrderId: orderId }, include: { user: true } });
  if (!ours || (ownerId && ours.userId !== ownerId)) throw new ApiError(404, "order_unknown", "That payment does not belong to this account.");
  if (ours.status === "PAID") return ours.user;

  const payment = await settled(orderId, paymentId);
  if (!payment || payment.amount !== ours.amount || payment.currency !== ours.currency) {
    throw new ApiError(422, "payment_incomplete", "That payment did not go through. Nothing was charged for the plan; try again.");
  }
  const [, user] = await db.$transaction([
    db.payment.update({ where: { id: ours.id }, data: { status: "PAID", razorpayPaymentId: payment.id, paidAt: new Date() } }),
    // Paid once and for good: PAID with no expiry.
    db.user.update({ where: { id: ours.userId }, data: { plan: "PAID", planExpiresAt: null } }),
  ]);
  return user;
}

/** A payment attempt failed. An order that was paid by another attempt stays paid. */
export async function markFailed(orderId: string) {
  await db.payment.updateMany({ where: { razorpayOrderId: orderId, status: "CREATED" }, data: { status: "FAILED" } });
}

/** The money went back, so the plan does too, unless another payment of theirs still stands. */
export async function revoke(paymentId: string) {
  const ours = await db.payment.findUnique({ where: { razorpayPaymentId: paymentId } });
  if (!ours || ours.status !== "PAID") return;
  await db.$transaction(async (tx) => {
    await tx.payment.update({ where: { id: ours.id }, data: { status: "REFUNDED" } });
    const stillPaid = await tx.payment.count({ where: { userId: ours.userId, status: "PAID" } });
    if (stillPaid === 0) await tx.user.update({ where: { id: ours.userId }, data: { plan: "FREE", planExpiresAt: null } });
  });
}
