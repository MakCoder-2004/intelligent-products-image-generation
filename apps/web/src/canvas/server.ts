import { envSchema } from "@ipig/core";
import { createDatabase, createDatabaseClient, type Database } from "@ipig/db";
import { createStorage } from "@ipig/db/storage";

const databaseEnv = envSchema.pick({ DATABASE_URL: true });

export async function withCanvasDatabase<T>(run: (db: Database) => Promise<T>) {
  const client = createDatabaseClient(databaseEnv.parse(process.env).DATABASE_URL);
  await client.connect();
  try {
    return await run(createDatabase(client));
  } finally {
    await client.end();
  }
}

export async function readCanvasImage(key: string) {
  const storage = createStorage(key.split("/")[0]);
  try {
    const image = await storage.get(key);
    if (image.contentType?.startsWith("image/") && image.bytes.byteLength > 0) return image;
  } catch (error) {
    if (error instanceof Error && (error.name === "NoSuchKey" || error.name === "NotFound")) return;
    throw error;
  } finally {
    storage.close();
  }
}
