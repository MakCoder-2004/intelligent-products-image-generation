import type { Database } from "../index.ts";
import { seedCategories, writeCategoryShotRules, type CategoryRuleInput } from "../queries.ts";

function shot(
  shotType: string,
  bodyPlacement: string | null = null,
  props: string[] = [],
): CategoryRuleInput {
  return { shotType, bodyPlacement, props };
}

export const defaultCategories = [
  {
    slug: "ring",
    nameAr: "خاتم",
    nameEn: "Ring",
    rules: [
      shot("On finger", "finger"),
      shot("Held between fingers", "between fingers"),
      shot("On plinth / ring box", null, ["plinth", "ring box"]),
      shot("Macro on surface"),
    ],
  },
  {
    slug: "anklet",
    nameAr: "خلخال",
    nameEn: "Anklet",
    rules: [
      shot("On ankle", "ankle", ["sand", "stone step", "water edge"]),
      shot("Flat lay on fabric"),
      shot("Draped on prop"),
      shot("Draped over curved prop", null, ["curved prop"]),
    ],
  },
  {
    slug: "chain-bracelet",
    nameAr: "انسيال",
    nameEn: "Chain bracelet",
    rules: [
      shot("On wrist", "wrist"),
      shot("Draped over curved prop", null, ["curved prop"]),
      shot("Flat lay"),
    ],
  },
  {
    slug: "hand-chain",
    nameAr: "Hand Chain",
    nameEn: "Hand Chain",
    rules: [shot("Worn on back of hand", "back of hand"), shot("Flat lay")],
  },
  {
    slug: "bangle",
    nameAr: "اسوره",
    nameEn: "Bangle",
    rules: [
      shot("On wrist", "wrist"),
      shot("On wrist (stacked)", "wrist"),
      shot("Standing on plinth", null, ["plinth"]),
      shot("On fabric"),
    ],
  },
  {
    slug: "necklace",
    nameAr: "سلسله",
    nameEn: "Necklace",
    rules: [
      shot("On neck / collarbone", "neck / collarbone"),
      shot("Hung on prop or bust", null, ["bust"]),
      shot("Held in hand", "hand"),
      shot("On draped fabric"),
    ],
  },
  {
    slug: "natural-stone-necklace",
    nameAr: "سلسله احجار طبيعيه",
    nameEn: "Natural-stone necklace",
    rules: [
      shot("On neck", "neck"),
      shot("Natural props", null, ["raw stones", "wood", "botanicals"]),
      shot("Hung on prop or bust", null, ["wood", "bust"]),
      shot("Flat lay"),
    ],
  },
  {
    slug: "brooch",
    nameAr: "Brooch",
    nameEn: "Brooch",
    rules: [
      shot("On lapel / blazer / scarf", "lapel / blazer / scarf"),
      shot("Close-up on fabric"),
      shot("On plinth", null, ["plinth"]),
    ],
  },
] as const;

export async function seedDefaultCategories(db: Database) {
  const categories = await seedCategories(
    db,
    defaultCategories.map(({ slug, nameAr, nameEn }) => ({
      slug,
      nameAr,
      nameEn,
    })),
  );
  for (const category of categories) {
    const defaults = defaultCategories.find(({ slug }) => slug === category.slug);
    if (defaults) await writeCategoryShotRules(db, category.id, defaults.rules, true);
  }
}
