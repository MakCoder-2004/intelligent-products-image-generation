import { expect, it } from "vitest";
import { metadataHeader, metadataRow } from "./metadata.ts";

it("writes a BOM, Excel-safe text and escaped Arabic provenance", () => {
  const file = { filename: "S1_2_4x5.jpg", kind: "original", format: "1080x1350" } as const;
  const check = { status: "pass", reason: "Matches the source" };
  const item = {
    sku: "خاتم,\"ذهبي\"",
    position: 2,
    categoryAr: "خاتم",
    categoryEn: "Ring",
    batch: "Spring\r\nStudio",
    batchId: "batch-id",
    reference: "=sample",
    referenceId: "reference-id",
    provider: "openai",
    model: "fake",
    estimatedCost: "0.200000",
    attempts: 2,
    qcStatus: "failed",
    qcDetails: {
      passed: false,
      fidelity: {
        geometry: check, stones: check, setting: check, chain: check, metalColor: check,
        stoneColors: check, placement: check, scale: check,
      },
      scene: { artifacts: check, unwantedMarks: check, brandColors: check },
      reasons: ["Stone, size", "لون"],
    },
    approvedAt: new Date("2026-10-04T09:23:12.000Z"),
  } as const;
  const line = metadataRow(file, item);
  expect(Buffer.from(metadataHeader).subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  expect(line).toBe("S1_2_4x5.jpg,\"خاتم,\"\"ذهبي\"\"\",خاتم,Ring,\"Spring\r\nStudio\",'=sample,Credits,fake,0.200000,2,failed,\"Stone, size; لون\",2026-10-04T09:23:12.000Z,original,1080x1350\r\n");
  expect(metadataRow(file, { ...item, qcDetails: { errorCode: "InvalidOutput", errorMessage: "Expected JSON, got text" } }))
    .toContain(',failed,"InvalidOutput; Expected JSON, got text",');
  expect(metadataRow(file, { ...item, qcDetails: { errorCode: "QcUnavailable" } }))
    .toContain(",failed,QcUnavailable,");
});
