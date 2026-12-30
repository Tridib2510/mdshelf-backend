import { env } from "../env.ts";
import { ApiError } from "../errors.ts";

/** The parts of Razorpay's order and payment that are used here. */
export type RzpOrder = { id: string; amount: number; amount_paid: number; currency: string; status: "created" | "attempted" | "paid" };
export type RzpPayment = {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
};

const notSetUp = () => new ApiError(503, "payments_off", "Payments are not set up yet.");

/** The Razorpay keys, or a 503 for the person asking when there are none. */
export function keys() {
  if (!env.razorpay) throw notSetUp();
  return env.razorpay;
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const { keyId, keySecret } = keys();
  let res: Response;
  try {
    res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    console.error("Razorpay could not be reached:", e);
    throw new ApiError(502, "payments_unavailable", "The payment service could not be reached. Try again in a moment.");
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: { code?: string; description?: string } }) | null;
  if (!res.ok || !data) {
    // Razorpay's own wording stays in the log: it can name keys and account settings.
    console.error(`Razorpay ${method} ${path} -> ${res.status}`, data?.error ?? "");
    if (res.status === 401) throw new ApiError(502, "payments_unavailable", "Payments are not working right now: the payment keys were refused.");
    throw new ApiError(502, "payments_unavailable", "The payment service refused that. Try again in a moment.");
  }
  return data;
}

export const createOrder = (order: { amount: number; currency: string; receipt: string; notes: Record<string, string> }) =>
  call<RzpOrder>("POST", "/orders", order);

export const fetchPayment = (id: string) => call<RzpPayment>("GET", `/payments/${encodeURIComponent(id)}`);

/** Take the money for a payment that the bank has only set aside so far. */
export const capturePayment = (id: string, amount: number, currency: string) =>
  call<RzpPayment>("POST", `/payments/${encodeURIComponent(id)}/capture`, { amount, currency });
