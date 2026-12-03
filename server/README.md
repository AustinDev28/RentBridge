# RentBridge server

This folder contains the Node.js API, PostgreSQL access through Prisma, account registration and sessions, password reset email delivery, agent verification, security middleware, and a health check. Checked-in migrations create the account, listing, status, and verification tables.

## Requirements

Review the production security gates in PRODUCTION_SECURITY.md before accepting real identity documents.

- Node.js 24 or newer
- npm
- PGlite for local development, or PostgreSQL for a deployed environment

## Install and configure

Production also requires Resend for account email verification. New production accounts cannot sign in until the owner verifies the address and chooses a fresh password from the verification link.

From the project root:

```powershell
cd server
npm install
Copy-Item .env.example .env
npm run db:generate
```

Edit `.env` and set `FRONTEND_ORIGIN` to the exact frontend origin. The example `DATABASE_URL` connects to the included PGlite development database.

To enable password reset emails, create a Resend API key, verify a sending domain in Resend, and set `RESEND_API_KEY` and `RESEND_FROM_EMAIL` in `server/.env`. Use a verified sender address such as `no-reply@yourdomain.com`. Keep the API key on the backend; never add it to a `VITE_` frontend variable. The reset link is built from `FRONTEND_ORIGIN` and points to `/user/reset-password`.

For a quick local database, start the included PGlite PostgreSQL-compatible server in one terminal:

```powershell
npm run db:dev
```

It keeps local development data in `server/.pglite/`. In a second terminal, apply the checked-in schema migrations:

```powershell
npm run db:migrate
```

### Start PostgreSQL with Docker

If Docker is installed and running, start a local PostgreSQL container:

```powershell
docker run --name rentbridge-postgres -e POSTGRES_USER=rentbridge -e POSTGRES_PASSWORD=rentbridge_dev -e POSTGRES_DB=rentbridge_dev -p 5432:5432 -d postgres:17
```

Use this connection URL in `.env`:

```text
DATABASE_URL=postgresql://rentbridge:rentbridge_dev@localhost:5432/rentbridge_dev
```

To stop and restart the container, use `docker stop rentbridge-postgres` and `docker start rentbridge-postgres`.

### Install PostgreSQL locally

Alternatively, install PostgreSQL with the official installer for your operating system or its package manager. Create a database and user, then put the resulting PostgreSQL URL in `DATABASE_URL`. Make sure the PostgreSQL service is running before starting the API.

## Run the server

From `server/`:

```powershell
npm run dev
```

For production mode:

```powershell
npm start
```

The server listens on port `4000` by default. Check the health endpoint from PowerShell with:

```powershell
curl.exe http://localhost:4000/health
```

When PostgreSQL is reachable, the endpoint returns HTTP 200 with `status: "ok"` and `database: "connected"`. When the database check fails, it returns HTTP 503 without exposing database error details.

## Authentication API

All authentication routes are under `/api/v1/auth`. Registration and login set an HTTP-only `rentbridge_session_v2` cookie scoped to `/api/v1`; send requests with browser credentials enabled so the cookie is stored and sent. The API stores only a hash of each session token in PostgreSQL. Auth requests have a separate limit of 30 requests per IP per 15 minutes.

- `POST /register` accepts `{ "name", "email", "password", "role" }`. `role` is `user` or `agent` and defaults to `user`. Agent registration also requires `phone` and `acceptedTerms: true`; `agencyName` is optional.
- `POST /login` accepts `{ "email", "password", "role? }`. Supplying `role: "agent"` checks that the account has an agent profile.
- `GET /session` returns the signed-in account for a valid session cookie.
- `DELETE /session` revokes the current session and clears the cookie.
- `POST /password-reset/request` accepts `{ "email" }`. It returns the same generic response whether the address is registered or not.
- `POST /password-reset/complete` accepts `{ "token", "password" }`. Reset tokens expire after 20 minutes and can be used once. Completing a reset changes the password, revokes existing sessions, and sends a password-changed notice.

In development and tests, registration remains immediate so local work does not depend on email delivery. In production, registration sends a one-time email verification link and creates no session until verification completes. The account owner must choose a fresh password on that page. Resend is required in production; delivery failures are logged without including the token. Password reset and verification requests return generic responses so they do not reveal whether an email belongs to an account.

Passwords must contain 8–128 characters and are stored using scrypt. Sessions expire after 30 days. Account creation and login return a limited public account object; password hashes and session tokens are never included in JSON responses.

The identity schema includes an account display name. Regenerate the Prisma client with `npm run db:generate` after schema changes. The checked-in initial migration can be applied with `npm run db:migrate`.

## Production database setup

Use a managed PostgreSQL service for staging and production. The bundled PGlite server is for local development only. Keep separate databases and credentials for development, staging, and production.

Configure these variables in the backend host's secret manager:

- `DATABASE_URL`: the provider's pooled connection string for API traffic.
- `DIRECT_URL`: the provider's direct PostgreSQL connection string for Prisma migrations and administration. For local development, both may point to the local PGlite server.
- `DB_POOL_MAX`: maximum application pool connections per backend instance (defaults to 5). Size this against the database connection limit and number of running instances.

Prisma Client uses `DATABASE_URL`; Prisma CLI commands such as `npm run db:migrate` use `DIRECT_URL` when it is set. Run `npm run db:migrate` as a deployment/release step against staging first, then production. Do not run `migrate dev` or reset commands against production. Keep database URLs out of source control and frontend variables. Enable provider-managed backups and test restoration before relying on production data.

The repository does not contain a production database URL because it must come from the selected database provider. The application is provider-neutral PostgreSQL; switching the host requires environment configuration and no schema rewrite.

## Deploy the API to Vercel

Create a separate Vercel project from this repository and set its Root Directory to `server`. `server/vercel.json` runs Prisma Client generation during the build and schedules expired status-media cleanup daily at 03:00 UTC. The cleanup endpoint requires `CRON_SECRET`; set a random secret of at least 32 characters in the Vercel project's Production environment. Daily scheduling works on Hobby plans; change the schedule only if the Vercel plan supports the desired frequency.

Set the Node.js version to 24.x. Set these Production environment variables in Vercel: `DATABASE_URL` (Render external connection URL with TLS enabled), `DIRECT_URL` (direct Render external URL with TLS enabled), `FRONTEND_ORIGIN` (the exact deployed frontend origin), `NODE_ENV=production`, `TRUST_PROXY_HOPS=1`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `VERIFICATION_HMAC_SECRET`, `VERIFICATION_ENCRYPTION_KEY`, and `CRON_SECRET`. Keep credentials out of `VITE_` variables. Render's internal database URL is reachable only by services on Render's private network, so a Vercel-hosted API must use the external URL.

Apply migrations as a one-time release step using the same direct database URL: from `server/`, set `DIRECT_URL` and run `npm run db:migrate`. Do not put the production URL in the repository or run migrations as part of each function invocation. Set the frontend's `VITE_API_BASE_URL` to the Vercel API URL ending in `/api/v1`, then redeploy the frontend. The existing root `vercel.json` remains the frontend SPA configuration.

## Property listings API

Public routes return only active listings:

- `GET /api/v1/agents` returns active agents who have an active listing or an active, unexpired status. It includes their display name, agency name, areas derived from active listing locations, active listing/status counts, and a verified flag after business verification approval.
- `GET /api/v1/listings` accepts optional `q`, `listingType` (`rent` or `sale`), `category`, `location`, `minPrice`, `maxPrice`, `page`, and `limit` filters.
- `GET /api/v1/listings/:id` returns one active listing.

Agent routes require an active agent session cookie:

- `GET /api/v1/agent/listings` returns the signed-in agent's listings.
- `POST /api/v1/agent/listings` creates a listing with `title`, `listingType`, `category`, `price`, and `location`; `beds`, `baths`, `sqft`, `description`, and `amenities` are optional. New listings start as `Pending review` and are not returned publicly.
- `PATCH /api/v1/agent/listings/:id` updates listing details owned by the signed-in agent.
- `PATCH /api/v1/agent/listings/:id/status` accepts `{ "status": "paused" }` for active listings and `{ "status": "active" }` to resume paused ones.
- `DELETE /api/v1/agent/listings/:id` removes an owned listing.

New listings enter the pending review queue and are not publicly visible until approved. During local development, open the frontend at `/admin/listings` to review them. The associated `GET /api/v1/dev/listings/review` and `PATCH /api/v1/dev/listings/review/:id` endpoints are enabled only when `NODE_ENV=development` and the request arrives over loopback; approval activates the listing and rejection marks it rejected. This is a local development workflow, not production moderation. Backend-authenticated agents use the agent routes above for dashboard listing management. New listings may include a `contactPhone`; public listing responses use it when present and otherwise fall back to the agent profile phone number.

## Agent status API

The 24-hour status feed uses the same active property listings:

- `GET /api/v1/statuses` returns active, unexpired statuses attached to active listings.
- `GET /api/v1/statuses/:id/media` streams the status photo or video while it is active.
- `POST /api/v1/statuses/:id/view` records a view, and `POST /api/v1/statuses/:id/action` accepts `{ "action": "propertyTapCount" }` or `{ "action": "contactTapCount" }`.
- `GET /api/v1/agent/statuses` returns the signed-in agent's active and past statuses.
- `POST /api/v1/agent/statuses` accepts an active `listingId`, a base64 encoded `mediaData` field, the MIME `mediaType`, optional `caption`, and video `durationSeconds`. Media files are limited to 20 MB and videos to 30 seconds. Identity approval allows 2 statuses per rolling 24 hours; business approval allows 5.
- `DELETE /api/v1/agent/statuses/:id` removes one of the signed-in agent's statuses.

Status media bytes are stored in PostgreSQL. Expired bytes are cleared by an hourly cleanup job while the API process is running. Database backups and WAL can retain old bytes after the live row is cleared. Before scaling, move media to private managed object storage with lifecycle deletion and configure backup retention.

The frontend uses the authenticated backend for statuses when an agent signs in through the backend. Existing browser-stored statuses remain available for legacy prototype accounts.

## Agent verification API

Backend-authenticated agents use these routes:

- `GET /api/v1/agent/verification` returns the current verification progress.
- `POST /api/v1/agent/verification/contact` accepts a phone number for review.
- `POST /api/v1/agent/verification/identity` accepts an ID type/number and three base64 documents (front, back, selfie), each up to 5 MB. The raw ID number is not stored; duplicate checks use an HMAC digest.
- `POST /api/v1/agent/verification/business` accepts company details and one registration document up to 5 MB.
- Each step also has a `/draft` route that stores text fields and file names so documents can be reselected before final submission.

Identity submission requires approved contact review, and business submission requires approved identity review. Uploads are size limited and checked against their declared file signatures; this does not scan for malware. Pending documents are encrypted with AES-256-GCM before being stored in PostgreSQL. VERIFICATION_HMAC_SECRET protects duplicate-ID digests and remains the legacy decryption key for existing version 1 documents. New documents use the separately configured VERIFICATION_ENCRYPTION_KEY and are marked as version 2. Production startup requires both secrets, each at least 32 characters. Keep both stable and private; changing either without a controlled key migration can make existing data unusable. Approved or rejected documents are deleted as part of review; review metadata and rejection reasons remain.

With no admin account configured yet, review is available through `/admin/verification` only in local development. Its `/api/v1/dev/verification/...` routes require `NODE_ENV=development` and a loopback connection. This local queue can download pending documents, approve/reject submissions, and suspend agent accounts; it does not provide production moderation access. Backend submissions and database verification state are used by the public directory and verified badges. Legacy prototype accounts still use browser storage.

## Run tests

Tests do not require a running database or real credentials:

```powershell
npm test
```

## Environment variables

See `.env.example`. `DATABASE_URL` and `FRONTEND_ORIGIN` are required; `DIRECT_URL` is optional and used by Prisma CLI when set. Production requires TLS mode in both database URLs, Resend email delivery, `VERIFICATION_HMAC_SECRET`, and `VERIFICATION_ENCRYPTION_KEY`. Keep the HMAC secret stable for duplicate-ID checks and legacy version 1 document decryption. `PORT` defaults to `4000`; `NODE_ENV` defaults to `development`; `TRUST_PROXY` defaults to `false`. `RATE_LIMIT_WINDOW_MS` and `RATE_LIMIT_MAX` default to 15 minutes and 300 requests. The database pool defaults to 5 connections per API instance with a five-second acquisition timeout.

Set `TRUST_PROXY_HOPS` to the exact number of trusted reverse-proxy hops. The legacy `TRUST_PROXY=true` setting trusts one hop. Restrict direct API access so clients cannot bypass those proxies; incorrect hop counts can let clients spoof their IP for rate limiting.

## Folders

- `src/config/` validates environment settings.
- `src/db/` owns the shared Prisma Client instance.
- `src/routes/` defines health and versioned API routers.
- `src/controllers/` handles HTTP request and response logic.
- `src/services/` contains health-check logic.
- `src/middleware/` contains request logging, 404, and error handling.
- `prisma/` contains the PostgreSQL schema and migrations for account identity, password resets, and property listings.
- `tests/` tests the app and config without starting a listener or using development data.
