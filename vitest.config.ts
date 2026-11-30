import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{apps,packages}/**/src/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "**/*.scale.test.ts"],
    // Skia rendering and Postgres integration tests can pass 5s when the whole suite runs in parallel.
    testTimeout: 20_000,
    // Integration files open pg-boss pools; one worker per core on a large machine exhausts
    // Postgres's default 100 connections ("too many clients already").
    maxWorkers: 6,
  },
});
