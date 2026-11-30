"use server";

import { setProviderBudgetCap, usdSchema } from "@ipig/db/ledger";
import { revalidatePath } from "next/cache";
import { withDatabase } from "../../../brand/selection";

type CapResult = "saved" | "invalid";

export async function saveCreditsCap(_previous: CapResult | undefined, form: FormData): Promise<CapResult> {
  const value = form.get("cap");
  if (typeof value !== "string") return "invalid";
  const normalized = value.trim().replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit))).replace("٫", ".");
  const cap = usdSchema.nullable().safeParse(normalized || null);
  if (!cap.success) return "invalid";
  await withDatabase((db) => setProviderBudgetCap(db, "openai", cap.data));
  revalidatePath("/spend");
  return "saved";
}
