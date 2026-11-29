import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/canvas/visual/*.visual.ts"],
    testTimeout: 60_000,
  },
});
