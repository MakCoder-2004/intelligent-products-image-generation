import { envSchema } from "@ipig/core";
import { createDatabase, createDatabaseClient } from "./index.ts";
import { runMigrations } from "./migrations.ts";

const { DATABASE_URL } = envSchema.pick({ DATABASE_URL: true }).parse(process.env);
const client = createDatabaseClient(DATABASE_URL);

try {
  await client.connect();
  await runMigrations(createDatabase(client));
  console.log("Database migrations applied");
} finally {
  await client.end();
}
