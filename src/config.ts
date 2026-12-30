import { z } from "zod";

const url = (name: string) => z.string({ error: `${name} is missing.` }).url(`${name} must be a full address, such as https://example.com.`);
const trimSlash = (s: string) => s.replace(/\/+$/, "");

const schema = z.object({
  SUPABASE_URL: url("SUPABASE_URL").transform(trimSlash),
  SUPABASE_ANON_KEY: z.string({ error: "SUPABASE_ANON_KEY is missing." }).min(1, "SUPABASE_ANON_KEY is missing."),
  DATABASE_URL: z
    .string({ error: "DATABASE_URL is missing." })
    .regex(/^postgres(ql)?:\/\//, "DATABASE_URL must start with postgresql://."),
  FRONTEND_URL: z.string().default("http://localhost:3000"),
  PUBLIC_URL: z.string().optional(),
  // Set by Render to the service's own https address.
  RENDER_EXTERNAL_URL: z.string().optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  // Payments are optional: without these, signing in works and the billing routes say that payments are not set up.
  RAZORPAY_KEY_ID: z.string().regex(/^rzp_(test|live)_/, "RAZORPAY_KEY_ID must start with rzp_test_ or rzp_live_.").optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
});

export type Config = {
  supabaseUrl: string;
  supabaseAnonKey: string;
  databaseUrl: string;
  /** Every origin the website may be served from. */
  frontendOrigins: string[];
  /** Where people are sent back to after signing in. */
  frontendUrl: string;
  /** This server's own address, as a browser reaches it. */
  publicUrl: string;
  port: number;
  /** Null until both Razorpay keys are set. `webhookSecret` may come later still. */
  razorpay: { keyId: string; keySecret: string; webhookSecret: string | null; live: boolean } | null;
};

/** Read the settings from the environment, or throw one Error that names everything that is wrong. */
export function parseConfig(source: Record<string, string | undefined>): Config {
  // An empty value in .env means "not set".
  const filled = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const parsed = schema.safeParse(filled);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.message}`).join("\n");
    throw new Error(`The backend cannot start. Check .env (see .env.example):\n${problems}`);
  }
  const e = parsed.data;
  const frontendOrigins = e.FRONTEND_URL.split(",").map((s) => trimSlash(s.trim())).filter(Boolean);
  const publicUrl = e.PUBLIC_URL ?? e.RENDER_EXTERNAL_URL;
  for (const origin of [...frontendOrigins, ...(publicUrl ? [publicUrl] : [])]) {
    if (!URL.canParse(origin)) throw new Error(`The backend cannot start. "${origin}" in .env is not a full address.`);
  }
  if (Boolean(e.RAZORPAY_KEY_ID) !== Boolean(e.RAZORPAY_KEY_SECRET)) {
    throw new Error("The backend cannot start. Check .env: set both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET, or neither.");
  }
  return {
    razorpay:
      e.RAZORPAY_KEY_ID && e.RAZORPAY_KEY_SECRET
        ? { keyId: e.RAZORPAY_KEY_ID, keySecret: e.RAZORPAY_KEY_SECRET, webhookSecret: e.RAZORPAY_WEBHOOK_SECRET ?? null, live: e.RAZORPAY_KEY_ID.startsWith("rzp_live_") }
        : null,
    supabaseUrl: e.SUPABASE_URL,
    supabaseAnonKey: e.SUPABASE_ANON_KEY,
    databaseUrl: e.DATABASE_URL,
    frontendOrigins,
    frontendUrl: frontendOrigins[0] ?? "http://localhost:3000",
    publicUrl: trimSlash(publicUrl ?? `http://localhost:${e.PORT}`),
    port: e.PORT,
  };
}
