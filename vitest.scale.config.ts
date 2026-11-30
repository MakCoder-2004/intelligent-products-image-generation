import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{apps,packages}/**/src/**/*.scale.test.ts"],
    fileParallelism: false,
    // The memory-bound test forces GC so it measures retained memory, not garbage awaiting collection.
    pool: "forks",
    execArgv: ["--expose-gc"],
  },
});
