import { z } from "zod";

const email = z
  .string({ error: "Enter your email address." })
  .trim()
  .toLowerCase()
  .pipe(z.email("That does not look like an email address.").max(254, "That email address is too long."));

export const signupBody = z.object({
  email,
  // Supabase's own rules (set in its dashboard) are applied as well; this is the floor.
  password: z
    .string({ error: "Choose a password." })
    .min(8, "Use at least 8 characters for the password.")
    .max(72, "Use at most 72 characters for the password."),
  name: z.string().trim().min(1).max(80, "That name is too long.").optional(),
});

export const loginBody = z.object({
  email,
  password: z.string({ error: "Enter your password." }).min(1, "Enter your password.").max(72, "That password is too long."),
});

/** What Razorpay Checkout returns to the page after a payment, under Razorpay's own names. */
export const verifyBody = z.object({
  razorpay_order_id: z.string().regex(/^order_[A-Za-z0-9]+$/),
  razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]+$/),
  razorpay_signature: z.string().regex(/^[0-9a-f]{64}$/i),
});

export const refreshBody = z.object({
  refreshToken: z.string({ error: "The refresh token is missing." }).min(1, "The refresh token is missing."),
});
