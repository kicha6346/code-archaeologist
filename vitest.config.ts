import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fileParallelism: false,
    isolate: false,
    testTimeout: 30_000,
    include: ["packages/*/tests/**/*.test.{ts,tsx}"],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/*.full.test.ts",
      "demo-targets/**",
      "fixtures/**"
    ]
  }
});
