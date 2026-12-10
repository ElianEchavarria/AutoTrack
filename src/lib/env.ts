/**
 * Typed, lazy access to required environment variables.
 *
 * Lazy (getters) so that importing a module never crashes tooling such as
 * `prisma generate` or unit tests; the error surfaces at first real use with a
 * message that says exactly what to fix.
 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable ${name}. See .env.example.`);
  }
  return value;
}

export const env = {
  get DATABASE_URL() {
    return required("DATABASE_URL");
  },
  get REDIS_URL() {
    return required("REDIS_URL");
  },
  get TOKEN_ENCRYPTION_KEY() {
    return required("TOKEN_ENCRYPTION_KEY");
  },
  get AUTH_GOOGLE_ID() {
    return required("AUTH_GOOGLE_ID");
  },
  get AUTH_GOOGLE_SECRET() {
    return required("AUTH_GOOGLE_SECRET");
  },
  /** Optional. Off by default only if explicitly set to "false". */
  get LLM_ENABLED() {
    return process.env.LLM_ENABLED !== "false";
  },
  get LLM_MODEL() {
    return process.env.LLM_MODEL?.trim() || "claude-haiku-5-5";
  },
  /** Per user per UTC day; a runaway mailbox can't run up an unbounded bill. */
  get LLM_DAILY_LIMIT() {
    const n = Number(process.env.LLM_DAILY_LIMIT ?? 400);
    return Number.isFinite(n) && n >= 0 ? n : 400;
  },
  /** Optional. "projects/<project>/topics/<topic>". Unset: no push, the worker polls instead. */
  get GMAIL_PUBSUB_TOPIC() {
    return process.env.GMAIL_PUBSUB_TOPIC?.trim() || null;
  },
  /** The audience set on the Pub/Sub push subscription (usually the webhook URL). */
  get PUBSUB_AUDIENCE() {
    return process.env.PUBSUB_AUDIENCE?.trim() || null;
  },
  /** The service account the push subscription signs its OIDC tokens as. */
  get PUBSUB_SERVICE_ACCOUNT() {
    return process.env.PUBSUB_SERVICE_ACCOUNT?.trim().toLowerCase() || null;
  },
  /**
   * How often the worker checks every connected mailbox for new mail. A safety net for
   * missed notifications when push is set up, the only update path when it isn't.
   */
  get SYNC_POLL_MINUTES() {
    const fallback = this.GMAIL_PUBSUB_TOPIC ? 30 : 2;
    const n = Number(process.env.SYNC_POLL_MINUTES ?? fallback);
    return Number.isFinite(n) && n >= 1 ? n : fallback;
  },
  /** Optional locally (emails go to .outbox/); required to send real email. */
  get RESEND_API_KEY() {
    return process.env.RESEND_API_KEY?.trim() || null;
  },
  get EMAIL_FROM() {
    return process.env.EMAIL_FROM?.trim() || "AutoTrack <onboarding@resend.dev>";
  },
  /** Public URL of the web app, for links in emails. */
  get APP_URL() {
    return (process.env.APP_URL?.trim() || "http://localhost:3000").replace(/\/+$/, "");
  },
  get isProduction() {
    return process.env.NODE_ENV === "production";
  },
};
