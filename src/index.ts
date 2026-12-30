import { app } from "./app.ts";
import { env } from "./env.ts";

const server = Bun.serve({ port: env.port, fetch: app.fetch });
console.log(`mdshelf backend: ${server.url}  (website: ${env.frontendOrigins.join(", ")})`);
console.log(
  env.razorpay
    ? `payments: on, ${env.razorpay.live ? "LIVE keys, real money" : "test keys"}${env.razorpay.webhookSecret ? "" : ", no webhook secret yet"}`
    : "payments: off (no Razorpay keys in .env)",
);
