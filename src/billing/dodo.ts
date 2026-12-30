import { env } from "../env.ts";
import { ApiError } from "../errors.ts";
import { PLAN } from "./plan.ts";

/** What Dodo Payments returns when a checkout session is made. */
export type DodoCheckoutSession = { session_id: string; checkout_url: string | null };

/** The parts of a Dodo Payments payment that are used here. */
export type DodoPayment = {
  payment_id: string;
  status: string | null;
  total_amount: number;
  currency: string;
  checkout_session_id: string | null;
  refund_status?: "partial" | "full" | null;
  product_cart?: { product_id: string; quantity: number }[] | null;
  metadata?: Record<string, unknown>;
};

type DodoProduct = {
  product_id: string;
  name?: string | null;
  metadata?: Record<string, unknown>;
};

type DodoList<T> = { items: T[] };

export type NewCheckoutSession = {
  product_cart: { product_id: string; quantity: number }[];
  customer?: { email: string; name?: string };
  return_url: string;
  cancel_url?: string;
  metadata?: Record<string, string>;
  feature_flags?: { allow_discount_code?: boolean };
};

const notSetUp = () => new ApiError(503, "payments_off", "Payments are not set up yet.");

/** The Dodo Payments settings, or a 503 for the person asking when there are none. */
export function keys() {
  if (!env.dodo) throw notSetUp();
  return env.dodo;
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const { apiKey, live } = keys();
  const base = live ? "https://live.dodopayments.com" : "https://test.dodopayments.com";
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    console.error("Dodo Payments could not be reached:", e);
    throw new ApiError(502, "payments_unavailable", "The payment service could not be reached. Try again in a moment.");
  }
  const data = (await res.json().catch(() => null)) as (T & { code?: string; message?: string }) | null;
  if (!res.ok || !data) {
    // Dodo's own wording stays in the log: it can name keys and account settings.
    console.error(`Dodo Payments ${method} ${path} -> ${res.status}`, data?.code ?? "", data?.message ?? "");
    if (res.status === 401) throw new ApiError(502, "payments_unavailable", "Payments are not working right now: the payment keys were refused.");
    if (res.status === 403) throw new ApiError(502, "payments_unavailable", "Payments are not working right now: the payment key does not have permission for that.");
    if (res.status === 404) throw new ApiError(404, "not_found", "The payment service could not find that.");
    throw new ApiError(502, "payments_unavailable", "The payment service refused that. Try again in a moment.");
  }
  return data;
}

export const createCheckoutSession = (session: NewCheckoutSession) =>
  call<DodoCheckoutSession>("POST", "/checkouts", session);

export const fetchPayment = (id: string) => call<DodoPayment>("GET", `/payments/${encodeURIComponent(id)}`);

const PLAN_MARK = { mdshelf_plan: PLAN.id };

let productIdPromise: Promise<string> | null = null;

/**
 * The Dodo product that is the plan. DODO_PAYMENTS_PRODUCT_ID wins; without it,
 * the product is found by its metadata or made once from PLAN. Test and live
 * mode have separate catalogs, so each key gets its own product.
 */
export function planProductId(): Promise<string> {
  const { productId } = keys();
  if (productId) return Promise.resolve(productId);
  if (!productIdPromise) {
    productIdPromise = findOrCreateProduct().catch((e) => {
      productIdPromise = null;
      throw e;
    });
  }
  return productIdPromise;
}

async function findOrCreateProduct(): Promise<string> {
  for (let page = 0; page < 10; page++) {
    const { items } = await call<DodoList<DodoProduct>>("GET", `/products?page_size=100&page_number=${page}`);
    const found = items.find((p) => p.metadata?.mdshelf_plan === PLAN.id);
    if (found) return found.product_id;
    if (items.length < 100) break;
  }
  const product = await call<DodoProduct>("POST", "/products", {
    name: PLAN.name,
    description: PLAN.description,
    price: { currency: PLAN.currency, price: PLAN.amount, type: "one_time_price", tax_inclusive: true },
    tax_category: "digital_products",
    metadata: PLAN_MARK,
  });
  return product.product_id;
}
