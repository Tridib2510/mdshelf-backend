import { app } from "./app.ts";
import { env } from "./env.ts";

const server = Bun.serve({ port: env.port, fetch: app.fetch });
console.log(`mdshelf backend: ${server.url}  (website: ${env.frontendOrigins.join(", ")})`);
console.log(
  env.dodo
    ? `payments: on, Dodo Payments ${env.dodo.live ? "LIVE key, real money" : "test key"}${env.dodo.webhookKey ? "" : ", no webhook secret yet"}`
    : "payments: off (no Dodo Payments key in .env)",
);
