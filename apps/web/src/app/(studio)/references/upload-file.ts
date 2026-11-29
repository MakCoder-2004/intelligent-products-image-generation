import { z } from "zod";

export const referenceImageTypes = ["image/jpeg", "image/png", "image/webp"] as const;
export const referenceImageLimitMb = 10;
const referenceImageBytes = referenceImageLimitMb * 1024 * 1024;

export const referenceImageSchema = z
  .file()
  .mime([...referenceImageTypes])
  .min(1)
  .max(referenceImageBytes);

export const uploadErrorSchema = z.enum([
  "type",
  "size",
  "invalidImage",
  "wrongBrand",
  "uploadFailed",
]);

export function referenceFileError(file: File): z.infer<typeof uploadErrorSchema> | undefined {
  if (file.size > referenceImageBytes) return "size";
  if (!referenceImageSchema.safeParse(file).success) return "type";
  if (!file.name.trim() || file.name.length > 255) return "invalidImage";
}
