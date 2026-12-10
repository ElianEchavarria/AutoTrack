# Deploying AutoTrack

Two processes, three services:

| Piece | Where | Why there |
| --- | --- | --- |
| Web app (Next.js) | **Vercel** | Serverless pages, server actions and the Pub/Sub webhook. Nothing long-running. |
| Worker (`src/worker/index.ts`) | **Railway** (or Fly.io) | Long-lived: BullMQ consumers, scheduled sweeps. Built from the root `Dockerfile`. |
| Postgres | Railway (or Neon/Supabase) | Shared by web and worker. |
| Redis | Railway (or Upstash *with* `noeviction`) | Queues. Must be reachable from both Vercel and the worker. |

Budget roughly 30–45 minutes the first time. Google's OAuth verification (step 7) takes longer
and only matters once people other than your test users sign in.

---

## 1. Postgres and Redis (Railway)

1. Create a Railway project → **New → Database → PostgreSQL**, then **New → Database → Redis**.
2. On the Redis service, set the eviction policy to **`noeviction`** (Variables → `REDIS_ARGS=--maxmemory-policy noeviction`, or a custom start command). BullMQ silently loses jobs under any evicting policy.
3. Copy both **public** connection URLs: Vercel connects from outside Railway's private network.
   - Postgres: append `?sslmode=require` if your provider needs TLS.
   - Redis: use the `rediss://` URL if offered.

## 2. Secrets you generate once

```bash
openssl rand -base64 32   # AUTH_SECRET
openssl rand -base64 32   # TOKEN_ENCRYPTION_KEY (must decode to 32 bytes; never rotate without re-encrypting tokens)
```

Use the **same** `TOKEN_ENCRYPTION_KEY` on web and worker: the web app encrypts the Gmail refresh token at sign-in, the worker decrypts it.

## 3. Google Cloud: production OAuth

In the Google Cloud project from local setup (or a new one for production):

1. **APIs & Services → Credentials → your OAuth client → Authorized redirect URIs**, add
   `https://<your-domain>/api/auth/callback/google`.
2. **Authorized JavaScript origins**: `https://<your-domain>`.
3. **OAuth consent screen**: app name, support email, privacy policy URL, and the single
   restricted scope `https://www.googleapis.com/auth/gmail.readonly`. While the app is in
   *Testing*, only listed test users can sign in (and their refresh tokens expire after 7 days).

## 4. Worker on Railway

1. In the same project: **New → GitHub repo → this repository**. Railway reads `railway.json`:
   it builds the `Dockerfile`, runs `npx prisma migrate deploy` before each deploy, and
   health-checks `GET /healthz` (200 when Redis is connected).
2. Variables (reference the database services with `${{Postgres.DATABASE_URL}}` / `${{Redis.REDIS_URL}}`):

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Postgres URL |
| `REDIS_URL` | Redis URL |
| `TOKEN_ENCRYPTION_KEY` | from step 2 |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | OAuth client (the worker refreshes access tokens) |
| `RESEND_API_KEY`, `EMAIL_FROM` | step 6; in production the worker refuses to send without a key |
| `APP_URL` | `https://<your-domain>` (links in reminder and digest emails) |
| `GMAIL_PUBSUB_TOPIC` | step 5 (leave unset to run on polling only) |
| `SYNC_POLL_MINUTES` | optional; defaults to 30 with push, 2 without |
| `LLM_ENABLED`, `ANTHROPIC_API_KEY`, `LLM_MODEL`, `LLM_DAILY_LIMIT` | optional LLM fallback; `LLM_ENABLED=false` runs rules only |

Run **one** worker replica. Jobs are safe to run concurrently (per-user lock, idempotent
writes), but one replica is plenty and keeps Gmail quota usage predictable.

**Fly.io instead:** `fly launch --no-deploy` (keeps the included `fly.toml`), then
`fly secrets set DATABASE_URL=... REDIS_URL=...` (same list) and `fly deploy`. The
`release_command` runs migrations; the HTTP check hits `/healthz`.

## 5. Gmail push (optional, recommended)

Without push the worker polls every 2 minutes; with it, new mail lands in seconds and polling
drops to a 30-minute safety net. Same commands as local setup, with the production URL:

```bash
gcloud pubsub topics create autotrack-gmail
gcloud pubsub topics add-iam-policy-binding autotrack-gmail \
  --member=serviceAccount:gmail-api-push@system.gserviceaccount.com --role=roles/pubsub.publisher
gcloud iam service-accounts create autotrack-push
gcloud pubsub subscriptions create autotrack-gmail-push --topic=autotrack-gmail \
  --push-endpoint=https://<your-domain>/api/gmail/push \
  --push-auth-service-account=autotrack-push@<project>.iam.gserviceaccount.com \
  --push-auth-token-audience=https://<your-domain>/api/gmail/push
```

Set on **both** web and worker: `GMAIL_PUBSUB_TOPIC=projects/<project>/topics/autotrack-gmail`.
On web also: `PUBSUB_AUDIENCE=https://<your-domain>/api/gmail/push` and
`PUBSUB_SERVICE_ACCOUNT=autotrack-push@<project>.iam.gserviceaccount.com`. The webhook rejects
any request whose OIDC token doesn't match both.

## 6. Email (Resend)

1. Add and verify your sending domain in Resend (SPF + DKIM DNS records).
2. Create an API key with *sending access* only.
3. `EMAIL_FROM="AutoTrack <notifications@your-domain>"`. The default `onboarding@resend.dev`
   only delivers to your own Resend account address.

## 7. Web app on Vercel

1. **Import** the repository. Framework preset: Next.js. Build command stays `next build`
   (`postinstall` runs `prisma generate`).
2. Environment variables (Production):

| Variable | Value |
| --- | --- |
| `DATABASE_URL`, `REDIS_URL` | public URLs from step 1 |
| `AUTH_SECRET` | from step 2 |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | OAuth client |
| `TOKEN_ENCRYPTION_KEY` | from step 2, same as the worker |
| `APP_URL` | `https://<your-domain>` |
| `GMAIL_PUBSUB_TOPIC`, `PUBSUB_AUDIENCE`, `PUBSUB_SERVICE_ACCOUNT` | step 5, if using push |

3. Deploy, add your domain, then confirm the redirect URI in step 3 matches it exactly.

Migrations run from the worker's pre-deploy step, so deploy the worker first whenever a
release includes a migration (or run `DATABASE_URL=... npx prisma migrate deploy` yourself).

## 8. Google verification (before real users)

`gmail.readonly` is a **restricted** scope. To leave *Testing* mode Google requires app
verification and an annual third-party security assessment (CASA). Until then, add each
user under *OAuth consent screen → Test users* (up to 100). Personal use never needs it.

---

## Smoke test after deploying

1. `curl https://<worker-host>/healthz` → `{"ok":true,"redis":"ready"}`.
2. Sign in on the web app; the Settings page shows Gmail *Syncing*, then *Connected*.
3. Worker logs show `backfill.completed` and, with push, `gmail.watch_registered`.
4. Send yourself a test confirmation email ("Thank you for applying to …"); with push it appears
   on the board within a minute, otherwise within one poll interval.
5. Settings → *Disconnect Gmail and delete all data* signs you out and removes the account.

## Operating notes

- **Logs** are one JSON object per line (`level`, `msg`, fields). Useful `msg` values:
  `gmail.rate_limited`, `sync.history_gap`, `push.rejected`, `job.failed`, `gmail.watch_failed`, `digest.sent`.
- **Gmail quota:** the client paces itself and backs off on 429/403 rate limits; a backfill of
  90 days for one user takes a few minutes.
- **Key rotation:** `AUTH_SECRET` can rotate (users sign in again). `TOKEN_ENCRYPTION_KEY`
  cannot without re-encrypting stored tokens; if lost, users must reconnect Gmail.
