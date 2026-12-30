import { createHmac, timingSafeEqual } from "node:crypto";

/** Whether `signature` is the hex HMAC-SHA256 of `message` under `secret`, compared in constant time. */
function signedBy(message: string, signature: string, secret: string): boolean {
  if (!secret || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(message).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

/**
 * What Razorpay Checkout hands the browser after a payment. It is signed with
 * the key secret, which only this server and Razorpay hold, so a browser cannot
 * make one up.
 */
export const checkoutSigned = (orderId: string, paymentId: string, signature: string, keySecret: string) =>
  signedBy(`${orderId}|${paymentId}`, signature, keySecret);

/** A webhook is signed over its body exactly as it was sent, so pass the raw text and not a parsed copy. */
export const webhookSigned = (rawBody: string, signature: string, webhookSecret: string) => signedBy(rawBody, signature, webhookSecret);

/** For tests, and for nothing else here. */
export const sign = (message: string, secret: string) => createHmac("sha256", secret).update(message).digest("hex");
