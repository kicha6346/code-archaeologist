import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fileParallelism: false,
    isolate: false,
    testTimeout: 90_000,
    include: ["packages/*/tests/**/*.test.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist/**", "demo-targets/**", "fixtures/**"]
  }
});
