"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { getActiveBrands, writeBrandCookie } from "./selection";

export async function switchBrand(value: string) {
  const id = z.uuid().safeParse(value);
  if (!id.success) return false;
  if (!(await getActiveBrands()).some((brand) => brand.id === id.data)) return false;
  await writeBrandCookie(id.data);
  refresh();
  return true;
}
