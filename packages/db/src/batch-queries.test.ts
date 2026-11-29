import { expect, test } from "vitest";
import { getBatchControlStatus } from "./batch-queries.ts";

test.each([
  ["queued", "paused", "queued", "canceled"],
  ["running", "paused", "running", "canceled"],
  ["paused", "paused", "running", "canceled"],
  ["canceled", undefined, undefined, "canceled"],
  ["completed", undefined, undefined, undefined],
  ["failed", undefined, undefined, undefined],
] as const)("controls batch status %s", (status, paused, resumed, canceled) => {
  expect(getBatchControlStatus(status, "pause")).toBe(paused);
  expect(getBatchControlStatus(status, "resume")).toBe(resumed);
  expect(getBatchControlStatus(status, "cancel")).toBe(canceled);
});
