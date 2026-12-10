import { execFileSync } from "node:child_process";
import { E2E_ENV } from "./env";

/** Create/migrate the e2e database, then seed it (see seed.ts). */
export default async function globalSetup() {
  const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { env: { ...process.env, ...E2E_ENV }, stdio: "inherit" });
  run("node", ["--import", "tsx", "e2e/create-db.ts"]);
  run("npx", ["prisma", "migrate", "deploy"]);
  run("npx", ["tsx", "e2e/seed.ts"]);
}
