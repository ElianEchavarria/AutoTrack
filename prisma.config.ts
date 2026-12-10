import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Prisma 7 no longer reads .env on its own. Node 22 can, without a dotenv dependency.
if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: {
    // Optional so `prisma generate` (postinstall) works before .env exists.
    url: process.env.DATABASE_URL ?? "",
  },
});
