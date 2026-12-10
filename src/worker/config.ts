/** Environment the worker cannot run without. Checked once at startup. */
export const WORKER_REQUIRED_ENV = [
  "DATABASE_URL",
  "REDIS_URL",
  "TOKEN_ENCRYPTION_KEY",
  "AUTH_GOOGLE_ID",
  "AUTH_GOOGLE_SECRET",
] as const;

export function missingWorkerEnv(env: Record<string, string | undefined> = process.env): string[] {
  return WORKER_REQUIRED_ENV.filter((name) => !env[name]?.trim());
}
