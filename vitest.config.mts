import dotenv from "dotenv";
import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

dotenv.config({ path: [".env.local", ".env"] });

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    retry: process.env.CI ? 3 : 0,
    coverage: {
      reporter: ["text", "json", "html"],
    },
    environment: "jsdom",
    globals: true,
    testTimeout: 120_000,
    include: ["./test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
    sequence: {
      // Seems there is some state leakage between anvil forks which causes undeterminstic failures
      concurrent: false, // Forces sequential execution within a single test file
    },
  },
});
