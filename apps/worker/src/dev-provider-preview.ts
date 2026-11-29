import { devJobStorageScope } from "@ipig/db/jobs";
import { createStorage, objectKey } from "@ipig/db/storage";
import type { ProviderImage } from "@ipig/providers";
import { randomUUID } from "node:crypto";

export async function saveDevProviderPreview(
  jobId: string,
  image: ProviderImage,
  environment: NodeJS.ProcessEnv,
) {
  try {
    const key = objectKey(devJobStorageScope, "dev-jobs", jobId, `${randomUUID()}.png`);
    const storage = createStorage(devJobStorageScope, environment);
    try {
      return (await storage.putImage({ key, ...image })).thumbnail.key;
    } finally {
      storage.close();
    }
  } catch (error) {
    console.warn("Could not store the dev job image preview:", error);
    return undefined;
  }
}
