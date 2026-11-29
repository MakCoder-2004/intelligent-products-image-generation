import { expect, test } from "vitest";
import { envSchema } from "./env.ts";

test("defaults to fake and rejects unknown provider modes", () => {
  const localEnv = {
    DATABASE_URL: "postgresql://ipig:ipig-local@127.0.0.1:5432/ipig",
    S3_ENDPOINT: "http://127.0.0.1:9000",
    S3_ACCESS_KEY: "ipig-local",
    S3_SECRET_KEY: "ipig-local-secret",
    S3_BUCKET: "ipig",
  };

  expect(envSchema.parse(localEnv)).toEqual({ ...localEnv, PROVIDER_MODE: "fake" });
  expect(envSchema.safeParse({ ...localEnv, PROVIDER_MODE: "unknown" }).success).toBe(false);
});
