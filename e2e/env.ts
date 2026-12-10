/**
 * Environment for the e2e web server and seeding: its own database and Redis DB, dummy
 * Google credentials (sign-in is replaced by a seeded session), LLM and email off.
 * Values from the real environment win, so CI can point at its own services.
 */
export const E2E_PORT = 3100;

export const E2E_ENV: Record<string, string> = {
  DATABASE_URL: "postgresql://autotrack:autotrack@localhost:5433/autotrack_e2e?schema=public",
  REDIS_URL: "redis://localhost:6379/14",
  AUTH_SECRET: "e2e-only-secret-not-used-anywhere-else-000000",
  AUTH_URL: `http://localhost:${E2E_PORT}`,
  AUTH_TRUST_HOST: "true",
  AUTH_GOOGLE_ID: "e2e-dummy",
  AUTH_GOOGLE_SECRET: "e2e-dummy",
  TOKEN_ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  LLM_ENABLED: "false",
  APP_URL: `http://localhost:${E2E_PORT}`,
  E2E_BASE_URL: `http://localhost:${E2E_PORT}`,
  ...Object.fromEntries(
    ["E2E_DATABASE_URL", "E2E_REDIS_URL"].flatMap((k) => (process.env[k] ? [[k.replace("E2E_", ""), process.env[k]!]] : [])),
  ),
};
