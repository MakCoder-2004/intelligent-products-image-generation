import { envSchema } from "@ipig/core";
import { createDatabaseClient } from "@ipig/db";

const databaseEnv = envSchema.pick({ DATABASE_URL: true });
const { DATABASE_URL } = databaseEnv.parse(process.env);
const client = createDatabaseClient(DATABASE_URL);

try {
  await client.connect();
  console.info("nothing to seed yet");
} finally {
  await client.end();
}
