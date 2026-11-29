import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/.next/",
      "**/next-env.d.ts",
      "**/dist/",
      "artifacts/",
      "test-results/",
      "playwright-report/",
    ],
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
  },
  {
    files: ["eslint.config.mjs"],
    extends: [js.configs.recommended],
  },
);
