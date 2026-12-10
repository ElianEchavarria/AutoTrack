import { existsSync } from "node:fs";

// Imported first by the worker entrypoint: ES modules evaluate imports before the
// importing module's body, so this must be its own module to run before db.ts.
if (existsSync(".env")) process.loadEnvFile(".env");
