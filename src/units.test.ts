import { describe, expect, test } from "bun:test";
import { parseConfig } from "./config.ts";
import { fromSupabase } from "./errors.ts";
import { bearer } from "./bearer.ts";
import { isPaid } from "./plan.ts";
import { PLAN } from "./billing/plan.ts";
import { checkoutSigned, sign, webhookSigned } from "./billing/signature.ts";
import { loginBody, signupBody, verifyBody } from "./schemas.ts";

const NOW = new Date("2027-01-01T00:00:00Z");
const day = 24 * 60 * 60 * 1000;

describe("isPaid", () => {
  test("a free account is not paid, whatever its expiry says", () => {
    expect(isPaid({ plan: "FREE", planExpiresAt: null }, NOW)).toBe(false);
    expect(isPaid({ plan: "FREE", planExpiresAt: new Date(NOW.getTime() + day) }, NOW)).toBe(false);
  });
  test("a paid plan with no expiry is paid", () => {
    expect(isPaid({ plan: "PAID", planExpiresAt: null }, NOW)).toBe(true);
  });
  test("a paid plan counts until its expiry and not after", () => {
    expect(isPaid({ plan: "PAID", planExpiresAt: new Date(NOW.getTime() + day) }, NOW)).toBe(true);
    expect(isPaid({ plan: "PAID", planExpiresAt: new Date(NOW.getTime() - day) }, NOW)).toBe(false);
    expect(isPaid({ plan: "PAID", planExpiresAt: NOW }, NOW)).toBe(false);
  });
});

describe("parseConfig", () => {
  const good = {
    SUPABASE_URL: "https://abc.supabase.co/",
    SUPABASE_ANON_KEY: "anon",
    DATABASE_URL: "postgresql://u:p@host:6543/postgres?pgbouncer=true",
  };
  test("fills in the local defaults", () => {
    const c = parseConfig(good);
    expect(c.supabaseUrl).toBe("https://abc.supabase.co");
    expect(c.port).toBe(4000);
    expect(c.frontendUrl).toBe("http://localhost:3000");
    expect(c.publicUrl).toBe("http://localhost:4000");
  });
  test("on Render its own address is the one Render gives, unless PUBLIC_URL says otherwise", () => {
    expect(parseConfig({ ...good, PORT: "10000", RENDER_EXTERNAL_URL: "https://x.onrender.com" }).publicUrl).toBe("https://x.onrender.com");
    expect(parseConfig({ ...good, RENDER_EXTERNAL_URL: "https://x.onrender.com", PUBLIC_URL: "https://api.example.com/" }).publicUrl).toBe("https://api.example.com");
  });
  test("takes several website origins and sends people back to the first", () => {
    const c = parseConfig({ ...good, FRONTEND_URL: "https://mdshelf.netlify.app/, http://localhost:3000" });
    expect(c.frontendOrigins).toEqual(["https://mdshelf.netlify.app", "http://localhost:3000"]);
    expect(c.frontendUrl).toBe("https://mdshelf.netlify.app");
  });
  test("names every missing setting, and treats an empty one as missing", () => {
    expect(() => parseConfig({ SUPABASE_URL: "", DATABASE_URL: "mysql://x" })).toThrow(/SUPABASE_URL is missing[\s\S]*SUPABASE_ANON_KEY is missing[\s\S]*DATABASE_URL must start/);
  });
  test("refuses a website address that is not one", () => {
    expect(() => parseConfig({ ...good, FRONTEND_URL: "localhost" })).toThrow(/not a full address/);
  });
});

describe("Razorpay settings", () => {
  const good = { SUPABASE_URL: "https://abc.supabase.co", SUPABASE_ANON_KEY: "anon", DATABASE_URL: "postgresql://u:p@host:6543/postgres" };
  test("payments are off without keys", () => {
    expect(parseConfig(good).razorpay).toBeNull();
  });
  test("test and live keys are told apart, and the webhook secret may come later", () => {
    expect(parseConfig({ ...good, RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "s" }).razorpay).toEqual({ keyId: "rzp_test_abc", keySecret: "s", webhookSecret: null, live: false });
    expect(parseConfig({ ...good, RAZORPAY_KEY_ID: "rzp_live_abc", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "w" }).razorpay).toMatchObject({ live: true, webhookSecret: "w" });
  });
  test("half a pair of keys, or a key that is not one, stops the start", () => {
    expect(() => parseConfig({ ...good, RAZORPAY_KEY_ID: "rzp_test_abc" })).toThrow(/both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET/);
    expect(() => parseConfig({ ...good, RAZORPAY_KEY_ID: "abc", RAZORPAY_KEY_SECRET: "s" })).toThrow(/rzp_test_ or rzp_live_/);
  });
});

describe("the plan", () => {
  test("is 150 rupees, in paise", () => {
    expect(PLAN.amount).toBe(15000);
    expect(PLAN.currency).toBe("INR");
  });
});

describe("Razorpay signatures", () => {
  const secret = "key-secret";
  const good = sign("order_A1|pay_B2", secret);
  test("a checkout result signed with the key secret passes", () => {
    expect(checkoutSigned("order_A1", "pay_B2", good, secret)).toBe(true);
    expect(checkoutSigned("order_A1", "pay_B2", good.toUpperCase(), secret)).toBe(true);
  });
  test("another order, another payment, another secret or a damaged signature fails", () => {
    expect(checkoutSigned("order_ZZ", "pay_B2", good, secret)).toBe(false);
    expect(checkoutSigned("order_A1", "pay_ZZ", good, secret)).toBe(false);
    expect(checkoutSigned("order_A1", "pay_B2", good, "other")).toBe(false);
    expect(checkoutSigned("order_A1", "pay_B2", good.slice(0, -1) + (good.endsWith("0") ? "1" : "0"), secret)).toBe(false);
    expect(checkoutSigned("order_A1", "pay_B2", "", secret)).toBe(false);
    expect(checkoutSigned("order_A1", "pay_B2", "not-hex", secret)).toBe(false);
    expect(checkoutSigned("order_A1", "pay_B2", good, "")).toBe(false);
  });
  test("a webhook is checked against its body exactly as sent", () => {
    const body = '{"event":"payment.captured","payload":{}}';
    const sig = sign(body, "hook-secret");
    expect(webhookSigned(body, sig, "hook-secret")).toBe(true);
    expect(webhookSigned(body.replace("captured", "failed"), sig, "hook-secret")).toBe(false);
    expect(webhookSigned(`${body} `, sig, "hook-secret")).toBe(false);
    expect(webhookSigned(body, sig, "key-secret")).toBe(false);
  });
  test("the checkout result must look like Razorpay's", () => {
    expect(verifyBody.safeParse({ razorpay_order_id: "order_A1", razorpay_payment_id: "pay_B2", razorpay_signature: good }).success).toBe(true);
    expect(verifyBody.safeParse({ razorpay_order_id: "A1", razorpay_payment_id: "pay_B2", razorpay_signature: good }).success).toBe(false);
    expect(verifyBody.safeParse({ razorpay_order_id: "order_A1", razorpay_payment_id: "pay_B2" }).success).toBe(false);
  });
});

describe("request bodies", () => {
  test("an email is trimmed and lowercased", () => {
    expect(loginBody.parse({ email: "  Ada@Example.COM ", password: "x" }).email).toBe("ada@example.com");
  });
  test("sign-up wants a real address and eight characters", () => {
    expect(signupBody.safeParse({ email: "nope", password: "longenough" }).success).toBe(false);
    expect(signupBody.safeParse({ email: "a@b.co", password: "short" }).success).toBe(false);
    expect(signupBody.safeParse({ email: "a@b.co", password: "longenough" }).success).toBe(true);
  });
  test("extra fields such as a plan are dropped", () => {
    expect(signupBody.parse({ email: "a@b.co", password: "longenough", plan: "PAID" })).toEqual({ email: "a@b.co", password: "longenough" });
  });
});

describe("bearer", () => {
  test("reads the token and nothing else", () => {
    expect(bearer("Bearer abc.def.ghi")).toBe("abc.def.ghi");
    expect(bearer("bearer abc")).toBe("abc");
    expect(bearer("Basic abc")).toBeUndefined();
    expect(bearer("Bearer a b")).toBeUndefined();
    expect(bearer(undefined)).toBeUndefined();
  });
});

describe("fromSupabase", () => {
  test("known failures get their own status and wording", () => {
    expect(fromSupabase({ code: "invalid_credentials" })).toMatchObject({ status: 401, code: "wrong_credentials" });
    expect(fromSupabase({ code: "user_already_exists" })).toMatchObject({ status: 409, code: "email_taken" });
    expect(fromSupabase({ code: "weak_password" })).toMatchObject({ status: 422 });
    expect(fromSupabase({ status: 429 })).toMatchObject({ status: 429 });
  });
  test("an unknown failure does not pass Supabase's text on", () => {
    const e = fromSupabase({ code: "something_new", message: "internal detail" });
    expect(e.status).toBe(502);
    expect(e.message).not.toContain("internal detail");
  });
});
