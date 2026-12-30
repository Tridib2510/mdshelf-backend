import { describe, expect, test } from "bun:test";
import { parseConfig } from "./config.ts";
import { fromSupabase } from "./errors.ts";
import { bearer } from "./bearer.ts";
import { isPaid } from "./plan.ts";
import { PLAN } from "./billing/plan.ts";
import { signWebhook, webhookSigned } from "./billing/signature.ts";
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

describe("Dodo Payments settings", () => {
  const good = { SUPABASE_URL: "https://abc.supabase.co", SUPABASE_ANON_KEY: "anon", DATABASE_URL: "postgresql://u:p@host:6543/postgres" };
  test("payments are off without a key", () => {
    expect(parseConfig(good).dodo).toBeNull();
  });
  test("test and live keys are told apart, and the rest may come later", () => {
    expect(parseConfig({ ...good, DODO_PAYMENTS_API_KEY: "dodo_test_abc" }).dodo).toEqual({
      apiKey: "dodo_test_abc",
      webhookKey: null,
      productId: null,
      returnUrl: "http://localhost:3000/",
      live: false,
    });
    expect(
      parseConfig({
        ...good,
        DODO_PAYMENTS_API_KEY: "dodo_live_abc",
        DODO_PAYMENTS_WEBHOOK_KEY: "whsec_w",
        DODO_PAYMENTS_PRODUCT_ID: "pdt_abc123",
        DODO_RETURN_URL: "https://mdshelf.example/thanks",
      }).dodo,
    ).toMatchObject({ live: true, webhookKey: "whsec_w", productId: "pdt_abc123", returnUrl: "https://mdshelf.example/thanks" });
  });
  test("the return URL falls back to the website's address", () => {
    const c = parseConfig({ ...good, FRONTEND_URL: "https://mdshelf.netlify.app/", DODO_PAYMENTS_API_KEY: "dodo_test_abc" });
    expect(c.dodo?.returnUrl).toBe("https://mdshelf.netlify.app/");
  });
  test("a key, product or return URL that is not one stops the start", () => {
    expect(() => parseConfig({ ...good, DODO_PAYMENTS_API_KEY: "abc" })).toThrow(/dodo_test_ or dodo_live_/);
    expect(() => parseConfig({ ...good, DODO_PAYMENTS_API_KEY: "dodo_test_abc", DODO_PAYMENTS_PRODUCT_ID: "abc" })).toThrow(/pdt_/);
    expect(() => parseConfig({ ...good, DODO_PAYMENTS_API_KEY: "dodo_test_abc", DODO_RETURN_URL: "localhost" })).toThrow(/full address/);
  });
});

describe("the plan", () => {
  test("is 150 rupees, in paise", () => {
    expect(PLAN.amount).toBe(15000);
    expect(PLAN.currency).toBe("INR");
  });
});

describe("Dodo Payments webhook signatures", () => {
  const secret = `whsec_${Buffer.from("test-signing-key").toString("base64")}`;
  const otherSecret = `whsec_${Buffer.from("other-key").toString("base64")}`;
  const id = "msg_1";
  const timestamp = "1800000000";
  const nowMs = Number(timestamp) * 1000;
  const body = '{"type":"payment.succeeded","data":{}}';
  const good = signWebhook(id, timestamp, body, secret);
  const headers = { id, timestamp, signature: good };

  test("a webhook signed with the secret passes, and other signatures in the header are allowed", () => {
    expect(webhookSigned(body, headers, secret, nowMs)).toBe(true);
    const other = signWebhook(id, timestamp, body, otherSecret);
    expect(webhookSigned(body, { ...headers, signature: `${other} ${good}` }, secret, nowMs)).toBe(true);
  });
  test("a changed body, another secret, a stale timestamp or a damaged header fails", () => {
    const damaged = good.slice(0, -1) + (good.endsWith("A") ? "B" : "A");
    expect(webhookSigned(body.replace("succeeded", "failed"), headers, secret, nowMs)).toBe(false);
    expect(webhookSigned(`${body} `, headers, secret, nowMs)).toBe(false);
    expect(webhookSigned(body, headers, otherSecret, nowMs)).toBe(false);
    expect(webhookSigned(body, headers, secret, nowMs + 6 * 60 * 1000)).toBe(false);
    expect(webhookSigned(body, { ...headers, id: "msg_2" }, secret, nowMs)).toBe(false);
    expect(webhookSigned(body, { ...headers, timestamp: "not-a-time" }, secret, nowMs)).toBe(false);
    expect(webhookSigned(body, { ...headers, signature: `v2,${good.slice(3)}` }, secret, nowMs)).toBe(false);
    expect(webhookSigned(body, { ...headers, signature: damaged }, secret, nowMs)).toBe(false);
    expect(webhookSigned(body, { ...headers, signature: "" }, secret, nowMs)).toBe(false);
    expect(webhookSigned(body, headers, "", nowMs)).toBe(false);
    expect(webhookSigned(body, headers, "whsec_!!!", nowMs)).toBe(false);
  });
  test("the checkout return must look like Dodo's", () => {
    expect(verifyBody.safeParse({ payment_id: "pay_A1b2C3" }).success).toBe(true);
    expect(verifyBody.safeParse({ payment_id: "A1b2C3" }).success).toBe(false);
    expect(verifyBody.safeParse({ razorpay_payment_id: "pay_A1b2C3" }).success).toBe(false);
    expect(verifyBody.safeParse({}).success).toBe(false);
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
