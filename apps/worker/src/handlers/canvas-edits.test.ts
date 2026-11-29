import { expect, it } from "vitest";
import { canvasEditPrompt } from "./canvas-edits.ts";

it("uses a PNG mask with Credits and describes the bounding box and region for Codex", () => {
  const request = {
    provider: "openai",
    operation: "edit",
    instruction: "Warm the background",
    mask: {
      key: "brand/canvas-edits/job/mask.png",
      bounds: { x: 0.04, y: 0.72, width: 0.2, height: 0.15 },
    },
  } as const;
  const size = { width: 1080, height: 1350 };
  const credits = canvasEditPrompt(request, size, true);
  const codex = canvasEditPrompt(request, size, false);
  expect(credits).toContain("transparent part of the attached mask");
  expect(credits).not.toContain("bounding box");
  expect(codex).toContain("lower left region");
  expect(codex).toContain("x=4.0%, y=72.0%, width=20.0%, height=15.0%");
  expect(codex).toContain("stones, shape, geometry, setting, chain type, metal color");
});
