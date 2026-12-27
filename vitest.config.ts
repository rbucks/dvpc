import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  // Tests must never pick up real credentials: do not read any .env file.
  envDir: false,
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["src/lib/**/*.test.ts"] },
      },
      {
        // Real routes, pages and sessions against a disposable local Postgres.
        extends: true,
        test: {
          name: "db",
          include: ["src/test/**/*.test.ts"],
          globalSetup: ["src/test/global-setup.ts"],
          setupFiles: ["src/test/setup.ts"],
          testTimeout: 20_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
