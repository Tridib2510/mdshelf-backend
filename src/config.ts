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
  // Payments are optional: without a key, signing in works and the billing routes say that payments are not set up.
  DODO_PAYMENTS_API_KEY: z
    .string()
    .regex(/^dodo_(test|live)_/, "DODO_PAYMENTS_API_KEY must start with dodo_test_ or dodo_live_.")
    .optional(),
  DODO_PAYMENTS_WEBHOOK_KEY: z.string().optional(),
  DODO_PAYMENTS_PRODUCT_ID: z
    .string()
    .regex(/^pdt_[A-Za-z0-9]+$/, "DODO_PAYMENTS_PRODUCT_ID must start with pdt_.")
    .optional(),
  DODO_RETURN_URL: z.string().url("DODO_RETURN_URL must be a full address, such as https://example.com/thanks.").optional(),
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
  /** Null until a Dodo Payments API key is set. `webhookKey` may come later still. */
  dodo: {
    apiKey: string;
    webhookKey: string | null;
    /** The Dodo product for the plan; null means find or make one on the first order. */
    productId: string | null;
    /** Where Dodo sends the browser back after checkout. */
    returnUrl: string;
    live: boolean;
  } | null;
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
  const frontendUrl = frontendOrigins[0] ?? "http://localhost:3000";
  return {
    dodo: e.DODO_PAYMENTS_API_KEY
      ? {
          apiKey: e.DODO_PAYMENTS_API_KEY,
          webhookKey: e.DODO_PAYMENTS_WEBHOOK_KEY ?? null,
          productId: e.DODO_PAYMENTS_PRODUCT_ID ?? null,
          returnUrl: e.DODO_RETURN_URL ?? `${frontendUrl}/`,
          live: e.DODO_PAYMENTS_API_KEY.startsWith("dodo_live_"),
        }
      : null,
    supabaseUrl: e.SUPABASE_URL,
    supabaseAnonKey: e.SUPABASE_ANON_KEY,
    databaseUrl: e.DATABASE_URL,
    frontendOrigins,
    frontendUrl,
    publicUrl: trimSlash(publicUrl ?? `http://localhost:${e.PORT}`),
    port: e.PORT,
  };
}
