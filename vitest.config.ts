import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Integration tests need Postgres and run via `npm run test:int` only.
    exclude: ["**/node_modules/**", "src/**/*.int.test.ts"],
    restoreMocks: true,
  },
});
