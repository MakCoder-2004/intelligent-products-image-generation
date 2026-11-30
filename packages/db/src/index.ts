import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema.ts";

export * from "./queries.ts";
export { getStudioOverview } from "./studio-overview.ts";
export * as schema from "./schema.ts";
export type Database = NodePgDatabase<typeof schema>;

export function createDatabaseClient(connectionString: string) {
  return new pg.Client({
    connectionString,
    connectionTimeoutMillis: 5000,
  });
}

export function createDatabase(client: pg.Client | pg.Pool): Database {
  return drizzle(client, { schema });
}
