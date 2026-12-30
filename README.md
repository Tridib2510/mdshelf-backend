# mdshelf backend

The account service for mdshelf: sign-up and login by email and password or by Google, through [Supabase Auth](https://supabase.com/docs/guides/auth), and the one paid plan, through [Dodo Payments](https://www.dodopayments.com/). Its two tables, `users` and `payments`, are in the Supabase database and reached through [Prisma](https://www.prisma.io/). It runs on [Bun](https://bun.sh) and is separate from the website: the site (the mdshelf repository) stays a set of static files and calls this service from the browser.

An account is free to make; the books and rooms open for an account with the plan. Progress is not stored here.

## Set it up

You need Bun 1.2 or newer and a Supabase project.

1. Install the packages and make your settings file:

   ```bash
   bun install          # also runs `prisma generate`
   cp .env.example .env
   ```

2. Fill in `.env`. It is ignored by git; never put real values in `.env.example`.

   | Setting | Where to find it |
   | --- | --- |
   | `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Supabase dashboard, Project Settings, API. Use the anon (publishable) key. The service-role key is not used. |
   | `DATABASE_URL` | The Connect button, ORMs, Prisma: the pooled string on port 6543, ending in `?pgbouncer=true`. |
   | `DIRECT_URL` | The same dialog: the string on port 5432. Only migrations use it. |
   | `FRONTEND_URL` | Where the website runs. Several origins may be listed with commas; people are sent back to the first. |
   | `PUBLIC_URL` | Where a browser reaches this service. |
   | `DODO_PAYMENTS_API_KEY` | Dodo Payments, Developer, API Keys. See [Set up Dodo Payments](#set-up-dodo-payments). |
   | `DODO_PAYMENTS_PRODUCT_ID` | Optional. The Dodo product for the plan; the service finds or makes one if left empty. |
   | `DODO_PAYMENTS_WEBHOOK_KEY` | The webhook signing secret (`whsec_…`). Can wait until the service has a public address. |
   | `DODO_RETURN_URL` | Optional. Where Dodo sends the browser back after checkout. Defaults to `FRONTEND_URL/`. |

   A password inside a connection string must be percent-encoded: write `@` as `%40`, `#` as `%23`, `/` as `%2F` and `:` as `%3A`.

3. In the Supabase dashboard, under Authentication:

   - **Sign In / Providers, Google:** turn it on and paste a Google OAuth client ID and secret. In the Google Cloud console, the client's authorised redirect URI is `https://YOUR-PROJECT-REF.supabase.co/auth/v1/callback`.
   - **URL Configuration, Redirect URLs:** add `http://localhost:4000/auth/callback` (Google returns here) and `http://localhost:3000/auth/callback/` (confirmation emails return here), and the same two for your real hosts.

4. Create the table:

   ```bash
   bun run db:deploy
   ```

5. Run it:

   ```bash
   bun run dev      # http://localhost:4000, restarts when a file changes
   ```

   Then start the website (the mdshelf repository) with `npm run dev` and open `http://localhost:3000/login/`.

## Put it on a host

The service is one long-running process. `render.yaml` describes it for [Render](https://render.com/): in the dashboard choose New, Blueprint, pick this repository, and fill in the values it asks for. On another host, the same three things apply:

| | |
| --- | --- |
| Build | `bun install && bunx prisma generate && bun run db:deploy` |
| Start | `bun run start` |
| Health check | `/health` |

Set every name from `.env.example` as an environment variable on the host; there is no `.env` file there. `PORT` is usually given by the host. Then:

- `PUBLIC_URL` is the service's own public address, and `FRONTEND_URL` the website's. On Render `PUBLIC_URL` may be left out: the address Render assigns is used.
- A free Render instance sleeps after 15 minutes without requests and takes up to a minute to wake. The first sign-in after a quiet spell is slow, and a Dodo Payments webhook that arrives while it sleeps may time out and be retried. Use a paid instance once real payments matter.
- Build the website with `NEXT_PUBLIC_API_URL` set to that same public address.
- Add `PUBLIC_URL/auth/callback` and `FRONTEND_URL/auth/callback/` to Supabase's redirect URLs, and point the Dodo Payments webhook at `PUBLIC_URL/billing/webhook`.
- If the host cannot reach `db.<project>.supabase.co` (it is IPv6 only), use the pooler host for `DIRECT_URL` too, on port 5432.

## Routes

Errors are `{ "error": { "code", "message" } }`. The message is written for the person using the site.

| Route | What it does |
| --- | --- |
| `GET /health` | `{ "ok": true }`. |
| `POST /auth/signup` | Body `{ email, password, name? }`. `201` with a session, or `202` with `{ "needsEmailConfirmation": true }` when Supabase asks for the address to be confirmed first. |
| `POST /auth/login` | Body `{ email, password }`. Returns `{ user, accessToken, refreshToken, expiresAt }`. |
| `GET /auth/google` | A link to follow, not a request to make: starts Google sign-in. |
| `GET /auth/callback` | Google sign-in ends here, and the browser is sent on to `FRONTEND_URL/auth/callback/` with the tokens after the `#`. |
| `POST /auth/refresh` | Body `{ refreshToken }`. Returns a new session. |
| `POST /auth/logout` | Ends this session. Needs the access token. |
| `GET /auth/me` | The account. Needs the access token. |

Routes that need the access token take it as `Authorization: Bearer <accessToken>`.

`user` looks like this:

```json
{
  "id": "…",
  "email": "ada@example.com",
  "name": "Ada",
  "avatarUrl": null,
  "provider": "email",
  "plan": "FREE",
  "planExpiresAt": null,
  "isPaid": false,
  "createdAt": "2026-12-30T10:00:00.000Z"
}
```

## The paid plan

There is one plan: ₹150, paid once through [Dodo Payments](https://www.dodopayments.com/), and it does not run out. The price is written in one place, `src/billing/plan.ts`, in paise. The website words it separately in `lib/site.ts` (`PLAN`); change both together.

- `users.plan` is `FREE` or `PAID`, and starts as `FREE`.
- `users.plan_expires_at` is when a paid plan runs out. This plan leaves it null.
- `isPaid()` in `src/plan.ts` is the single place that decides whether an account is paid right now. Use it, or the `isPaid` field of `user`, and not `plan` by itself.
- `payments` has a row for every attempt to buy: the Dodo Payments checkout session (`dodo_session_id`), the payment that settled it (`dodo_payment_id`), the amount and a status (`CREATED`, `PAID`, `FAILED`, `REFUNDED`).

No route lets a person set their own plan. It changes only after this service has checked Dodo Payments' webhook signature (or, when the browser returns, matched the payment to a checkout session it made for that person) and then asked Dodo Payments itself whether the payment succeeded for that session. Dodo Payments is the merchant of record: it collects the money, handles tax and sends receipts. The product's price in Dodo and `PLAN.amount` must match.

### Set up Dodo Payments

1. In the Dodo Payments dashboard, switch to **Test Mode**, then Developer, API Keys, Create API key. Give it write access to **Checkout Sessions**, **Products** (needed if the service makes the product itself) and **Customers**, and read access to **Payments**; the **Checkout & customer portal** preset plus Products Write, or Full access, covers this. Put the key in `.env` as `DODO_PAYMENTS_API_KEY` (`dodo_test_…`), and restart. The start line says `payments: on, Dodo Payments test key`.
2. A one-time product is needed for the plan. Either create one in the dashboard under Products priced ₹150 (INR, 15000 paise) and put its id (`pdt_…`) in `DODO_PAYMENTS_PRODUCT_ID`, or leave that empty and the service finds or makes one on the first order (this needs Products Write). Test and live mode have separate catalogs, so each has its own product. If you change the price, change `src/billing/plan.ts`, the Dodo product and the website's `PLAN` together.
3. Test with Dodo's [test mode cards and methods](https://docs.dodopayments.com/miscellaneous/test-mode-vs-live-mode). No money moves in Test Mode. The browser returns to `DODO_RETURN_URL` (default `FRONTEND_URL/`) with `?payment_id=…&status=…&email=…` added.
4. When the service has a public address, add a webhook in the dashboard (Developer, Webhooks): URL `PUBLIC_URL/billing/webhook`, and the events `payment.succeeded`, `payment.failed`, `payment.cancelled` and `refund.succeeded`. Copy the endpoint's signing secret (`whsec_…`) into `.env` as `DODO_PAYMENTS_WEBHOOK_KEY`. Without the webhook, paying still works when the browser returns and the website calls `/billing/verify`; the webhook is what credits someone who closed the tab at the wrong moment, and what takes the plan back after a full refund.
5. For real money, create a **Live Mode** key (`dodo_live_…`), and do steps 2 to 4 in Live Mode too. In live mode the domain of `DODO_RETURN_URL` (or `FRONTEND_URL`) must be approved in Dodo Payments (Website Approval), and the site needs contact, terms, privacy and refund pages.

Without the key, signing in works as before and the billing routes answer `503`.

### Billing routes

| Route | What it does |
| --- | --- |
| `GET /billing/plan` | The plan, and whether payments are on. Public. |
| `POST /billing/order` | Needs the access token. Makes a Dodo Payments checkout session and returns `{ orderId, sessionId, checkoutUrl, amount, currency, name, description }`. Send the browser to `checkoutUrl`. `409` if the account already has the plan. |
| `POST /billing/verify` | Needs the access token. Body is `{ payment_id }`, the value Dodo adds to the return URL. Returns the updated `user`. |
| `POST /billing/webhook` | Called by Dodo Payments. Trusted only if the Standard Webhooks headers `webhook-id`, `webhook-timestamp` and `webhook-signature` match the raw body. |

Verify and the webhook both end in the same `grant()` / `grantByPayment()` (`src/services/billing.ts`), which gives the plan once however many times it is called.

The website has to change with the provider: it no longer opens Razorpay Checkout in the page. It posts to `/billing/order`, sends the browser to the returned `checkoutUrl`, and on the return page reads `payment_id` from the query string and posts it to `/billing/verify` (or refreshes the account once the webhook has credited it).

### What the lock on the website is, and is not

The website is static files, so it is the browser that hides the books and rooms from accounts without the plan (`lib/access.ts` in the website's repository lists the pages that stay open). That keeps visitors out; it does not stop someone who reads the page source, and the chapters are also in the public repository. What cannot be faked is the account itself: `isPaid` comes only from here.

## How it is organised

| Path | Purpose |
| --- | --- |
| `prisma/schema.prisma`, `prisma/migrations/` | The table and its history. |
| `prisma.config.ts` | Tells the Prisma CLI where the schema is and to migrate over `DIRECT_URL`. |
| `src/config.ts`, `src/env.ts` | Read and check the settings. The service refuses to start and names what is missing. |
| `src/routes/auth.ts` | The routes above. |
| `src/middleware/auth.ts` | Checks the access token. |
| `src/services/users.ts` | Makes or refreshes a person's row when they sign in. |
| `src/supabase.ts`, `src/db.ts` | The Supabase and Prisma clients. |
| `src/plan.ts`, `src/schemas.ts`, `src/errors.ts` | The plan rule, the shapes of request bodies, and error wording. |
| `src/billing/` | The plan and its price, the calls to Dodo Payments, and the Standard Webhooks signature check. |
| `src/routes/billing.ts`, `src/services/billing.ts` | The billing routes, and the giving and taking back of the plan. |

Things worth knowing:

- Supabase keeps the identities (passwords, the link to Google) in its own `auth.users`. A row in `users` has the same id and is made the first time that person signs in.
- The migration turns on row level security for `users` with no policies. Supabase serves every table in `public` through its data API to anyone with the anon key, and this shuts that door. The service connects as the table's owner, which row level security does not apply to.
- The browser keeps the two tokens and sends the access token with each request. Nothing is kept in cookies across sites, so the website and this service can live on different domains.

## Changing the schema

Edit `prisma/schema.prisma`, then:

```bash
bun run db:migrate    # writes a migration and applies it to the database in .env
```

Prisma is pinned to version 7. Version 8 of the `prisma` package is a different tool with a different workflow; do not upgrade to it without reading its guide.

## Checks

```bash
bun run test      # the plan rule, settings, request bodies, Dodo Payments webhook signatures and error wording
bun run lint      # types
```
