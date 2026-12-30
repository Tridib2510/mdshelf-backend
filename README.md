# mdshelf backend

The account service for mdshelf: sign-up and login by email and password or by Google, through [Supabase Auth](https://supabase.com/docs/guides/auth), and the one paid plan, through [Razorpay](https://razorpay.com/). Its two tables, `users` and `payments`, are in the Supabase database and reached through [Prisma](https://www.prisma.io/). It runs on [Bun](https://bun.sh) and is separate from the website: the site (the mdshelf repository) stays a set of static files and calls this service from the browser.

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
- A free Render instance sleeps after 15 minutes without requests and takes up to a minute to wake. The first sign-in after a quiet spell is slow, and a Razorpay webhook that arrives while it sleeps may time out and be retried. Use a paid instance once real payments matter.
- Build the website with `NEXT_PUBLIC_API_URL` set to that same public address.
- Add `PUBLIC_URL/auth/callback` and `FRONTEND_URL/auth/callback/` to Supabase's redirect URLs, and point the Razorpay webhook at `PUBLIC_URL/billing/webhook`.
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

There is one plan: ₹150, paid once through [Razorpay](https://razorpay.com/), and it does not run out. The price is written in one place, `src/billing/plan.ts`, in paise. The website words it separately in `lib/site.ts` (`PLAN`); change both together.

- `users.plan` is `FREE` or `PAID`, and starts as `FREE`.
- `users.plan_expires_at` is when a paid plan runs out. This plan leaves it null.
- `isPaid()` in `src/plan.ts` is the single place that decides whether an account is paid right now. Use it, or the `isPaid` field of `user`, and not `plan` by itself.
- `payments` has a row for every attempt to buy: the Razorpay order, the payment that settled it, the amount and a status (`CREATED`, `PAID`, `FAILED`, `REFUNDED`).

No route lets a person set their own plan. It changes only after this service has checked Razorpay's signature and then asked Razorpay itself whether the payment was captured, for the right order and the full amount.

### Set up Razorpay

1. In the Razorpay dashboard, switch to **Test Mode**, then Account & Settings, API Keys, Generate Key. Put the two values in `.env` as `RAZORPAY_KEY_ID` (`rzp_test_…`) and `RAZORPAY_KEY_SECRET`, and restart. The start line says `payments: on, test keys`.
2. Pay with Razorpay's [test cards and UPI ids](https://razorpay.com/docs/payments/payments/test-card-details/). No money moves in Test Mode.
3. When the service has a public address, add a webhook in the dashboard (Account & Settings, Webhooks): URL `PUBLIC_URL/billing/webhook`, a secret of your choosing, and the events `payment.captured`, `order.paid`, `payment.failed` and `refund.processed`. Put the secret in `.env` as `RAZORPAY_WEBHOOK_SECRET`. Without the webhook, paying still works; the webhook is what credits someone who closed the tab at the wrong moment, and what takes the plan back after a full refund.
4. For real money, repeat step 1 in **Live Mode** (`rzp_live_…`). Razorpay will want the site to have contact, terms, privacy and refund pages before it turns Live Mode on.

Without the keys, signing in works as before and the billing routes answer `503`.

### Billing routes

| Route | What it does |
| --- | --- |
| `GET /billing/plan` | The plan, and whether payments are on. Public. |
| `POST /billing/order` | Needs the access token. Makes a Razorpay order and returns what Razorpay Checkout needs: `{ orderId, amount, currency, keyId, name, description, prefill }`. `409` if the account already has the plan. |
| `POST /billing/verify` | Needs the access token. Body is what Checkout hands the page: `razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`. Returns the updated `user`. |
| `POST /billing/webhook` | Called by Razorpay. Trusted only if `X-Razorpay-Signature` matches the body. |

Verify and the webhook both end in the same `grant()` (`src/services/billing.ts`), which gives the plan once however many times it is called.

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
| `src/billing/` | The plan and its price, the calls to Razorpay, and the two signature checks. |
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
bun test          # the plan rule, settings, request bodies, Razorpay signatures and error wording
bun run lint      # types
```
