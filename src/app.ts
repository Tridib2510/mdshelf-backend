import { Hono } from "hono";
import { cors } from "hono/cors";
import { env } from "./env.ts";
import { ApiError, errorBody } from "./errors.ts";
import { auth } from "./routes/auth.ts";
import { billing } from "./routes/billing.ts";

export const app = new Hono();

// Only the website may call this from a browser. No cookies cross origins: sessions travel in the Authorization header.
app.use(
  "*",
  cors({
    origin: env.frontendOrigins,
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: ["Authorization", "Content-Type"],
    maxAge: 600,
  }),
);

app.get("/health", (c) => c.json({ ok: true }));
app.route("/auth", auth);
app.route("/billing", billing);

app.notFound((c) => c.json(errorBody(new ApiError(404, "not_found", "There is nothing at this address.")), 404));

app.onError((e, c) => {
  if (e instanceof ApiError) return c.json(errorBody(e), e.status);
  // The cause goes to the log, never to the browser.
  console.error(e);
  return c.json(errorBody(new ApiError(500, "server_error", "Something went wrong on our side. Try again in a moment.")), 500);
});
