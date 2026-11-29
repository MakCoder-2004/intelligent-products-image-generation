import { envSchema } from "@ipig/core";
import {
  createDatabase,
  createDatabaseClient,
  listActiveBrands,
  listBrandRecords,
  type Database,
} from "@ipig/db";
import { cookies } from "next/headers";
import { cache } from "react";

export const brandCookie = "BRAND_ID";

export async function withDatabase<T>(operation: (db: Database) => PromiseLike<T>): Promise<T> {
  const { DATABASE_URL } = envSchema.pick({ DATABASE_URL: true }).parse(process.env);
  const client = createDatabaseClient(DATABASE_URL);
  try {
    await client.connect();
    return await operation(createDatabase(client));
  } finally {
    await client.end();
  }
}

export const getActiveBrands = cache(() => withDatabase(listActiveBrands));

export const getSelectedBrandId = cache(async () => {
  const [cookieStore, brands] = await Promise.all([cookies(), getActiveBrands()]);
  const id = cookieStore.get(brandCookie)?.value;
  return brands.find((brand) => brand.id === id)?.id ?? brands[0]?.id;
});

export async function querySelectedBrandList<T>(
  query: (db: Database, brandId: string) => PromiseLike<T[]>,
): Promise<T[]> {
  const id = await getSelectedBrandId();
  return id ? withDatabase((db) => listBrandRecords(db, id, query)) : [];
}

export async function writeBrandCookie(id: string) {
  (await cookies()).set(brandCookie, id, {
    httpOnly: true,
    maxAge: 365 * 24 * 60 * 60,
    path: "/",
    sameSite: "lax",
  });
}
