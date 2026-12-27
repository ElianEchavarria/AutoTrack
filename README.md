# AutoTrack

**An internship application tracker that updates itself from your Gmail.**

Connect Gmail once. AutoTrack finds recruiting emails (application confirmations, OA invites,
interview requests, offers, rejections), classifies them with a rules-first / LLM-fallback
pipeline, and moves cards on a Kanban board with no manual entry. Anything it isn't sure
about goes to a *Needs review* queue instead of silently changing your data.

> Status: **all 5 phases done** (backfill, rules + LLM classifier, matching, review queue, eval, real-time sync, reminders, weekly digest, stats, company merging, end-to-end test, deployment). See [Roadmap](#roadmap) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Architecture

```mermaid
flowchart LR
    subgraph Client
        UI[Next.js App Router<br/>Board · Review · Stats · Settings]
    end

    subgraph Web["Web (Vercel)"]
        RSC[Server Components<br/>+ Server Actions]
        AUTH[Auth.js<br/>Google OAuth, gmail.readonly]
        HOOK[/api/gmail/push<br/>Pub/Sub webhook/]
    end

    subgraph Worker["Worker (Railway / Fly.io)"]
        Q[(Redis<br/>BullMQ)]
        W[Worker process]
        CLS[Classifier<br/>1. rules → 2. LLM fallback]
        MATCH[Application matcher<br/>company aliases + role]
    end

    subgraph Google
        GMAIL[Gmail API]
        PUBSUB[Cloud Pub/Sub]
    end

    DB[(PostgreSQL<br/>Prisma)]
    LLM[Claude API<br/>Haiku 5.5]
    MAIL[Resend]

    UI --> RSC --> DB
    UI --> AUTH --> DB
    GMAIL -- users.watch --> PUBSUB -- push (OIDC-signed) --> HOOK
    HOOK -- verify OIDC, enqueue,<br/>dedupe by historyId --> Q
    RSC -- enqueue backfill --> Q
    Q --> W
    W -- history.list / messages.get<br/>(bodies in memory only) --> GMAIL
    W --> CLS -- ambiguous only,<br/>stripped text --> LLM
    CLS --> MATCH --> DB
    W -- reminders + weekly digest --> MAIL
```

**Request path vs. work path.** The web app never talks to Gmail on a user's request path.
Everything slow or retryable (backfill, message processing, reminders, digests) is a BullMQ job
in a separate worker process, so the UI stays fast and failures retry with backoff instead of
surfacing as 500s.

### Repository layout

```
prisma/schema.prisma        Data model (see comments for privacy invariants)
src/auth.ts                 Auth.js config: Google provider, DB sessions, encrypted adapter
src/app/                    Routes. (dashboard)/ is the authenticated area
src/components/             UI. ui/ holds shadcn/ui primitives
src/lib/                    Framework-free utilities (crypto, env, concurrency, status config)
src/server/gmail/           Read-only Gmail REST client, token refresh, MIME parsing
src/server/classifier/      Rules classifier, extraction, and the rules -> LLM pipeline
src/server/llm/             Claude fallback: text minimization, structured output, pricing
src/server/review/          Confirm / correct / dismiss for the Needs-review queue
src/server/eval/            Eval metrics and the labeled-dataset format
src/server/applications/    Event-log status derivation, matching, manual overrides
src/server/pipeline/        processMessage (one email), runBackfill (90 days), runIncrementalSync
src/server/pubsub/          Push webhook: OIDC verification, notification parsing
src/server/reminders/       Reminder planning (48h / 24h), scheduling and sending
src/server/digest/          Weekly digest: schedule (local Monday 8:00) and content
src/server/notify/          Resend mailer (or local .outbox/) and email templates
src/server/stats/           Response rate, funnel and time-per-stage from the event log
src/server/queue/           BullMQ queues and Redis connection
src/worker/                 Worker process: all queues and the scheduled sweeps
e2e/                        Playwright happy path, its seed and isolated environment
docs/DEPLOYMENT.md          Vercel + Railway/Fly.io deployment guide
Dockerfile, railway.json,   Worker image and host configs; .github/workflows/ci.yml runs every test
  fly.toml
scripts/                    seed-demo, eval, eval-export, llm-stats, rebuild, notify-preview
src/generated/prisma/       Generated Prisma client (gitignored)
```

---

## Local setup

**Prerequisites:** Node ≥ 22.12, Docker Desktop, a Google Cloud project.

### 1. Google Cloud (one-time, ~5 minutes)

1. Create a project at <https://console.cloud.google.com>.
2. **APIs & Services → Library**: enable the **Gmail API**.
3. **Google Auth Platform → Branding / Audience**: set up the consent screen as an *External*
   app in *Testing* mode, and add your own Google address under **Test users**.
4. **Data access**: add the scope `.../auth/gmail.readonly`.
5. **Clients → Create client → Web application**, with this authorized redirect URI:
   `http://localhost:3000/api/auth/callback/google`
6. Copy the client ID and secret into `.env` (`AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`).

> `gmail.readonly` is a Google *restricted* scope. In Testing mode you're limited to 100 test
> users and **refresh tokens expire after 7 days**, so expect to sign in again weekly during
> development. Production use requires Google's verification and a security assessment.

### 2. Run it

```bash
cp .env.example .env              # then fill in the values (see comments in the file)
npm install                       # also generates the Prisma client
npm run infra:up                  # Postgres on :5433, Redis on :6379
npm run db:deploy                 # apply migrations
npm run dev                       # web app: http://localhost:3000
npm run worker:dev                # background worker (second terminal)
```

Sign in with Google and the worker starts scanning the last 90 days. Progress shows on the board.

**No recruiting email handy?** After signing in once, load 25 synthetic emails through the real
pipeline: `npm run demo:seed -- you@gmail.com`.

Generate the two secrets with `openssl rand -base64 32` (`AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`).

**LLM fallback (optional).** Set `ANTHROPIC_API_KEY` in `.env` (create one in the Claude Console),
or run `ant auth login` once if you use the `ant` CLI. Without credentials everything still works:
emails the rules can't settle go to Needs review instead.

**New mail, reminders and digests.** With no extra setup the worker checks every connected
mailbox for new mail every 2 minutes, and reminder and digest emails are written to `.outbox/`
(open the `.html` files in a browser). `npm run notify:preview -- you@gmail.com` renders this
week's digest and a sample reminder from your real board. To send real email, set
`RESEND_API_KEY` (Resend's test sender `onboarding@resend.dev` delivers only to your own Resend
account address; use a verified domain for anyone else).

### 3. Gmail push notifications (optional; needs a public URL)

Polling is enough locally. Push makes updates near-instant and lets polling drop to a 30-minute
safety net. It needs an HTTPS URL Pub/Sub can reach: your deployment, or a tunnel to
`localhost:3000` while developing.

```bash
PROJECT=your-project-id
gcloud services enable pubsub.googleapis.com --project $PROJECT
gcloud pubsub topics create gmail-push --project $PROJECT
# Let Gmail publish to the topic.
gcloud pubsub topics add-iam-policy-binding gmail-push --project $PROJECT \
  --member=serviceAccount:gmail-api-push@system.gserviceaccount.com --role=roles/pubsub.publisher
# The identity Pub/Sub signs push requests as.
gcloud iam service-accounts create autotrack-push --project $PROJECT
gcloud pubsub subscriptions create gmail-push-sub --project $PROJECT --topic gmail-push \
  --push-endpoint=https://YOUR_HOST/api/gmail/push \
  --push-auth-service-account=autotrack-push@$PROJECT.iam.gserviceaccount.com \
  --push-auth-token-audience=https://YOUR_HOST/api/gmail/push \
  --ack-deadline=30
```

Then in `.env`:

```bash
GMAIL_PUBSUB_TOPIC="projects/your-project-id/topics/gmail-push"
PUBSUB_AUDIENCE="https://YOUR_HOST/api/gmail/push"
PUBSUB_SERVICE_ACCOUNT="autotrack-push@your-project-id.iam.gserviceaccount.com"
```

Restart both the web app and the worker. The worker registers a watch for each connected mailbox
within a few minutes (and renews it before its 7-day expiry); Settings shows "New mail: Real time"
once it's active.

### 4. Measure accuracy on your own mail

```bash
npm run eval:export -- you@gmail.com   # ~300 of your emails -> eval/data/private/ (gitignored)
# open eval/data/private/labels.csv in a spreadsheet and fill in the `label` column
npm run eval                           # rules only: free
npm run eval -- --llm                  # rules + LLM fallback: real API calls, a few cents
```

The report (accuracy, per-class precision/recall, confusion matrix, rules-vs-LLM share, cost)
goes to `eval/results/` and contains no email text. Misclassified emails are listed in
`eval/data/private/` for you to inspect. Delete `eval/data/private/` when you're done: it is the
only place AutoTrack ever writes email bodies to disk.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm run worker:dev` | background worker; restarts on changes to `src/` or `.env` |
| `npm run check` | typecheck + lint + unit tests |
| `npm run test:e2e` | Playwright happy path against a production build on port 3100 with its own database (`autotrack_e2e`); uses your installed Chrome |
| `npm run test:int` | integration tests against real Postgres (`autotrack_test`, created automatically) and Redis (DB 15) |
| `npm run demo:seed -- <email>` | load synthetic recruiting emails for a signed-in user (local DB only) |
| `npm run eval` | score the classifier on your labeled set (`--llm` adds the fallback, `--fixtures` for a smoke test) |
| `npm run eval:export -- <email>` | build a labeling sheet from your mailbox (local DB only) |
| `npm run llm:stats` | production routing share (rules / LLM / manual) and average LLM cost per user |
| `npm run rebuild -- <email>` | re-scan a mailbox with the current classifier (refuses if you moved cards by hand) |
| `npm run notify:preview -- <email>` | render this week's digest and a sample reminder from your board |
| `npm run infra:up` / `infra:down` | start / stop Postgres and Redis |
| `npm run db:migrate` | create/apply a migration in dev |
| `npm run db:studio` | browse the database |

---

## Design decisions

**Rules first, LLM second.** Most recruiting email comes from a handful of ATS domains
(Greenhouse, Lever, Workday, HackerRank, CodeSignal) with formulaic subjects. Deterministic
rules handle those for free, instantly, and explainably (`Email.matchedRule` records which one
fired). The LLM only sees what rules can't resolve, and anything below a confidence threshold
goes to human review rather than auto-applying.

**What reaches the LLM.** An email goes to Claude only when the rules are unsure, found no
company, or saw recruiting-sounding language without a status phrase ("we'd like to move you
forward to the next round"); `npm run llm:stats` and the eval report the actual share. Before the call, `src/server/llm/prepare.ts` cuts quoted replies, signatures and
footers, replaces links, email addresses, phone numbers and long ids with tags, swaps the owner's
name for `[candidate]`, hides a person's mailbox name, and caps the body at 2,000 characters.
The email is wrapped as untrusted data, and the answer is a JSON-schema-validated object, so a
prompt injection inside an email can at worst mislabel that one email. The model runs with
thinking off: a five-way label on a short email doesn't need it, and the eval will show if that's
wrong. Each call's tokens and cost are logged per user (`LlmUsage`), and a per-user daily cap
(`LLM_DAILY_LIMIT`) bounds spend. Without credentials or over the cap, the rules result stands
and unsure emails wait in review.

**The LLM's answer is merged, not trusted wholesale.** It decides the label; the company and role
fall back to what the rules extracted, and the rules' deadline wins because it applies the user's
time zone deterministically. An LLM deadline is accepted only if it's within 120 days after the
email. The board changes automatically only above the same 0.8 confidence threshold.

**Matching uses the strongest signal available.** An email in a Gmail thread that is already on
a card joins that card. Otherwise the company is resolved by alias, then by a loose key that
ignores spacing, case and "&" (so "Riotgames" from a domain and "Riot Games" from a sentence
merge, keeping the nicer spelling), then by the employer's domain. Within a company, roles match
exactly or as refinements ("Software Engineer Intern" vs. "... Intern - Full Stack"); "Data
Analyst Intern" and "Data Engineer Intern" stay separate. A company is never merged with a
different legal entity ("Citadel" vs. "Citadel Securities").

**Reviewing feeds back into matching.** Confirming a review item creates the same email-backed
event an automatic match would, and the company spelling you type becomes an alias, so later
emails with that name match on their own. "Not recruiting" deletes the stored sender and subject,
leaving only the Gmail id, like any other non-recruiting email.

**Extraction is tested on real failures.** The first scan of a real mailbox produced about ten
wrong company names (job requisition ids, dates from a newsletter, the owner's own first name
from a greeting, hiring-software vendors instead of employers). Each became a regression test
with the owner's name replaced. Bulk mail (`List-Unsubscribe`, not from a hiring platform) whose
status phrase appears only in the body is capped below the auto-apply threshold: that is how
workshop promotions read as "rejection" or "offer".

**Privacy is enforced by the schema, not by good intentions.**
- There is no column that could hold an email body. Bodies are parsed in worker memory and dropped.
- Non-recruiting emails keep only their Gmail message id (needed for idempotency): no sender,
  no subject. AutoTrack doesn't build a shadow copy of your inbox.
- Only `gmail.readonly` is requested, and a unit test fails if anyone adds another Gmail scope.
- Every user-owned table cascades from `User`, so "delete my data" is a single transactional
  `DELETE`, preceded by revoking the grant at Google.

**OAuth tokens are encrypted at rest (AES-256-GCM).** A small adapter *decorator* wraps the
official Prisma adapter instead of forking it, so upstream fixes still apply and encryption is
unit-tested in isolation. GCM is authenticated: a tampered or wrong-key ciphertext fails loudly
rather than decrypting to garbage. Values are versioned (`v1.…`) so the key can be rotated
without downtime. The OIDC ID token is discarded, since nothing needs it after sign-in.

**Re-consent updates tokens.** Auth.js only stores tokens the *first* time an account is linked.
Google's consent screen lets users untick Gmail, so a user who fixes that by signing in again
would otherwise stay disconnected. A `signIn` event persists the fresh tokens and scopes, and the
UI shows *why* Gmail isn't connected (scope not granted vs. no refresh token).

**Database sessions over JWTs.** Deleting a user or revoking access ends their sessions
immediately, and no user data lives in a cookie. The cost, one indexed lookup per request,
is negligible here.

**Idempotency by construction.** `Email` is unique on `(userId, gmailMessageId)`, so backfill,
push notifications, and job retries can all deliver the same message safely. Reminders are unique
on `(application, kind, dueAt, leadHours)`, so a retried job never sends a reminder twice.

**Companies have aliases.** Name normalization can't safely decide whether "Citadel LLC" and
"Citadel Securities" are the same employer (they're different legal entities). Every known name is
a row in `CompanyAlias`, so merging duplicates (a user action) re-points aliases and applications
without rewriting history, and future emails under either name match automatically.

**Status is derived from an event log, not mutated.** Every email that changes an application
appends an `Event` with the email's real-world time; `Application.status` is a pure fold over
that log (`src/server/applications/status.ts`). A backfill, live push notifications and job
retries deliver mail in arbitrary order, and this makes the result order-independent: an
integration test ingests the same emails forwards and backwards and asserts identical boards.
Automation only moves forward through the funnel (a resent "thanks for applying" can't undo an
interview), with Offer and Rejected sharing the terminal rank.

**A manual override always wins, but nothing is hidden.** Dragging a card appends a MANUAL event
and sets `manualOverrideAt`; while it is set, the latest manual event is the status. Emails keep
being logged, and if a newer one disagrees the card says "Emails say Rejected. Use that", which
clears the override and re-derives from the log.

**Rules first, explainably.** Stage 1 scores weighted *phrases* per label (subject counts 1.5x),
not single keywords: "offer" alone also appears in "we'd like to offer you an interview" and in
every promotional email. Strong evidence for several labels resolves by precedence
(Offer > Rejection > Interview > OA > Applied, since rejections routinely say "thank you for
applying"); a genuine conflict drops confidence below the auto-apply threshold (0.8). Weak words
like "unfortunately" from a non-recruiting sender are treated as noise, so newsletters don't
flood the review queue. Quoted reply history is stripped before matching.

**Fetch instead of `googleapis`.** We use four read-only Gmail endpoints. A ~100 MB SDK isn't
worth it; the client in `src/server/gmail/client.ts` handles token refresh on 401, exponential
backoff with full jitter on 429/5xx (honoring `Retry-After`), and shares one in-flight token
refresh across parallel requests.

**Gmail's rate limit is discovered, not assumed.** Gmail throttles each user below its
documented quota (it also limits requests in flight), and full-jitter retries lost against a
sustained limit: a real 1,200-email scan dropped 159 messages. The client now paces request
starts adaptively (slows down sharply on each rate limit, speeds up gradually on success),
pauses every parallel request together when one is throttled, retries with a guaranteed
minimum wait, and keeps 4 fetches in flight. The same scan then finished with zero failures.

**Backfill is resumable and gap-free.** Message ids already in the database are skipped before
any Gmail call, so retries and re-scans are cheap. The mailbox `historyId` is recorded at the
*start* of the scan: incremental sync resumes from before the first scanned message, so overlap
is deduplicated and gaps are impossible.

**Push for speed, polling for correctness.** A Gmail notification says only "this mailbox
changed, up to historyId N"; it carries no message ids. So every trigger (push, or the poll
sweep) means the same thing to the worker: read `history.list` from the stored cursor, process
what's new, then move the cursor. Push can drop or delay notifications, and a watch can lapse,
so a poll sweep runs anyway: every 30 minutes with push, every 2 without (local dev, where
Pub/Sub can't reach you). The cursor moves only forward and only after the messages before it
are stored, so a crash re-reads (deduplicated) rather than skips.

**historyId gaps.** Gmail keeps about a week of history. A cursor older than that (worker down,
user idle) gets a 404, and the sync falls back to a bounded re-scan: mail received since a day
before the last successful sync, at most 90 days, with a fresh cursor taken *before* listing so
nothing arrives in between. Ids are compared as `BigInt`: they're uint64 and exceed `Number`'s
exact range.

**The webhook trusts nothing it can't verify.** Anyone can POST to `/api/gmail/push`, so a
request counts only if its OIDC token is RS256-signed by one of Google's current keys (refetched
once on an unknown key id, since Google rotates them), issued by `accounts.google.com`, unexpired,
for our audience (so a token minted for another service can't be replayed), and for our push
service account. That is a short `node:crypto` module against Google's JWKS instead of a
dependency. Response codes follow Pub/Sub's retry semantics: 204 acknowledges anything retrying
won't fix (unknown mailbox, already-synced historyId, malformed body), 500 only for a queue
outage so Pub/Sub redelivers. Idempotency is layered: a notification at or below the stored
cursor is dropped, the sync job id comes from the historyId (redelivery = same job), and
messages dedupe on `gmailMessageId`.

**One sync per mailbox at a time.** Two notifications for one mailbox would read the same history
twice. Each sync holds a short Redis lock per user; a job that finds the lock taken goes back to
BullMQ's delayed set for 5 seconds and then usually finds nothing new (one cheap `history.list`).

**Reminders are derived, like status.** Reminders are recomputed in the same transaction as every
status change (new email, review confirmation, drag on the board), from the application's emails
and current column: 48 h and 24 h before each OA deadline or interview, or one right away if the
deadline arrives with less than a day's notice. Inserts skip existing rows (unique on application,
kind, due time, lead time), so re-planning never reschedules or resends; only pending reminders
are cancelled (card rejected, OA superseded by an interview). At send time everything is checked
again, and a reminder whose deadline passed during an outage is cancelled rather than sent late.

**The digest is per user, local time, once a week.** A sweep every 15 minutes finds users whose
local time is Monday after 8:00 (time zones come from the browser). "After" rather than "at", so a
worker that was down at 8:00 still sends at 9:00. The ISO week is claimed in the database with a
compare-and-set before sending, so overlapping sweeps or a retried job send one digest; if sending
fails, the claim is released for the retry. "No response" means still in Applied with no email
from the company for 21 days. An empty week sends nothing.

**Email without the user's mailbox.** Reminders and digests come from AutoTrack's own address via
Resend's REST API (a `fetch`, no SDK), never from the user's Gmail: the scope stays read-only.
Every send carries an idempotency key derived from what it is (`reminder-<id>`,
`digest-<user>-<week>`), so a job retried after a timeout can't send twice. Validation errors
(bad sender, invalid address) fail permanently; rate limits and outages retry. Without an API key,
local development writes emails to `.outbox/`; production refuses to drop them silently.

**The queue degrades loudly, not silently.** The web app's Redis client has no offline queue
and enqueues time out after 5 s, so a Redis outage surfaces as a clear error instead of a hung
request. One backfill job per user (a deterministic job id) collapses double-clicks and
repeated sign-ins, but only *pending* jobs dedupe: a failed job is cleared and re-queued, since
BullMQ would otherwise silently ignore the request (covered by a Redis-backed regression test).
Connection errors log once per outage instead of a stack trace per reconnect attempt.

**Per-user write serialization.** All application writes for a user run under a Postgres
transaction-scoped advisory lock. This removes races (two emails from a brand-new company
creating it twice) across the web app and the worker without a distributed lock service.

**Tested against a real database.** Idempotency, ordering, locking and cascade deletion live in
Postgres, so `npm run test:int` exercises them there rather than against mocks. The suite
refuses to run unless the database name ends in `_test`.

**A failed message holds the sync cursor.** The history cursor only moves past mail that was
processed. If a message still fails after a second try, the job retries from the same cursor, so
a Gmail or database hiccup can't silently drop an email. Only the last attempt gives up on it
(logged as `sync.messages_abandoned`), so one unreadable message can't block a mailbox; a
Re-scan still finds it. The per-user sync lock is renewed while a sync runs, because catching
up after downtime can outlast any fixed expiry.

**Stats say what they count.** The response rate only counts applications older than 7 days
(yesterday's application hasn't had a chance to get a reply), and time-per-stage uses email
timestamps only, never manual drags, which record when you moved the card rather than when it
happened. Each tile states its denominator. The charts are plain HTML/SVG with a table view
and keyboard-focusable bars: no chart library for four simple figures.

**One end-to-end test, on a production build.** Playwright drives `next build && next start`
on its own port and database, with a seeded session standing in for Google sign-in (Google's
page can't and shouldn't be automated). It covers the loop that matters: emails became cards,
a drag survives a reload, the review queue clears, stats render, and deletion signs you out.

**Worker as a container, web as serverless.** The worker runs the same `tsx` entrypoint as in
development, so there's no second build to drift. Migrations run in the worker's pre-deploy
step, and `/healthz` reports Redis state so the host restarts a worker that can't reach it.

**Auth checks live next to data access.** Every page and server action calls `requireUser()`.
There is no middleware-only gate, because server actions are public POST endpoints and a layout
check alone wouldn't protect them.

---

## Roadmap

- [x] **Phase 1:** scaffold, Docker Compose, Prisma schema, Google auth, dashboard shell, account deletion
- [x] **Phase 2:** Gmail backfill (90 days), rules classifier, drag-and-drop Kanban, BullMQ worker
- [x] **Phase 3:** LLM fallback, application matching, Needs-review queue, eval script
- [x] **Phase 4:** Pub/Sub push + watch renewal, incremental sync with gap recovery, reminders, weekly digest
- [x] **Phase 5:** stats page, company merging, Playwright E2E, polish, deployment guide
