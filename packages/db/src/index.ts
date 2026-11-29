import pg from "pg";

export function createDatabaseClient(connectionString: string) {
  return new pg.Client({
    connectionString,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
  });
}
