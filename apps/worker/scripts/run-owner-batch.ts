import { parseArgs } from "node:util";
import { runOwnerBatch } from "../src/owner-batch.ts";

const { values } = parseArgs({
  options: {
    batch: { type: "string" },
    preview: { type: "boolean" },
    activate: { type: "boolean" },
    serve: { type: "boolean" },
  },
});

runOwnerBatch(values, process.env).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
