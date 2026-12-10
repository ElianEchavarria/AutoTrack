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
  get isProduction() {
    return process.env.NODE_ENV === "production";
  },
};
