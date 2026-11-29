import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{apps,packages}/**/src/**/*.test.ts"],
    // Skia rendering and Postgres integration tests can pass 5s when the whole suite runs in parallel.
    testTimeout: 20_000,
  },
});
