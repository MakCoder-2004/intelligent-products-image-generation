import { isHighRejection } from "../reference-feedback.ts";
import { handChainPlacementSceneTag } from "./reference-recipe.ts";
import { plannerInputSchema } from "./types.ts";
import type { PlannerInput, Reference, VariantPlan, VariantReason } from "./types.ts";

const normalize = (value: string) => value.toLowerCase();
const HIGH_REJECTION_SCORE_PENALTY = 5;
const handChainSourcePlacements = new Map([
  ["on wrist", "wrist"],
  ["on wrist (stacked)", "wrist"],
  ["on finger", "finger"],
]);

function tagSet(values: string[] = []) {
  return new Set(values.map(normalize));
}

function matchesPlacement(value: string | undefined, allowed: Set<string>) {
  if (!value) return allowed.size === 0;
  if (allowed.has(normalize(value))) return true;
  const parts = value
    .split(/\s*(?:[,،/&]|\band\b)\s*/i)
    .map((part) => normalize(part.trim()))
    .filter(Boolean);
  return parts.length > 0 && parts.every((part) => allowed.has(part));
}

function matchingTags(values: string[] = [], candidates: Set<string>) {
  return [...tagSet(values)].filter((value) => candidates.has(value));
}

function cameraFit(product: PlannerInput["product"], reference: Reference) {
  const source = product.camera;
  const target = reference.recipe.camera;
  const reasons: VariantReason[] = [];
  if (!source || !target) return { score: 0, reasons };

  let score = 0;
  if (normalize(source.angle) === normalize(target.angle)) {
    score += 2;
    reasons.push({ code: "camera_direction", values: { direction: target.angle } });
  }

  const productDegrees = source.elevationDegrees;
  const referenceDegrees = target.elevationDegrees;
  if (productDegrees !== undefined && referenceDegrees !== undefined) {
    const elevationFit = Math.max(0, 1 - Math.abs(productDegrees - referenceDegrees) / 45);
    if (elevationFit > 0) {
      score += elevationFit;
      reasons.push({ code: "camera_elevation", values: { referenceDegrees, productDegrees } });
    }
  }
  return { score, reasons };
}

export function renderVariantReasons(reasons: readonly VariantReason[]): string {
  return reasons
    .map(({ code, values }) => {
      switch (code) {
        case "category_match":
          return `Matches the confirmed category ${values.category} and its allowed ${values.shotType} shot.`;
        case "product_features":
          return `Fits product features (${values.tags.join(", ")}).`;
        case "product_style":
          return `Shares the product style (${values.tags.join(", ")}).`;
        case "product_mood":
          return `Shares the product mood (${values.tags.join(", ")}).`;
        case "category_prop_preference":
          return `Uses props preferred for this shot (${values.tags.join(", ")}).`;
        case "brand_mood":
          return `Fits the mood for ${values.brand} (${values.tags.join(", ")}).`;
        case "brand_preference":
          return `Uses details preferred by ${values.brand} (${values.tags.join(", ")}).`;
        case "camera_direction":
          return `Matches the product photo's ${values.direction} camera direction.`;
        case "camera_elevation":
          return `Camera elevation is close to the product photo's (${values.referenceDegrees}° versus ${values.productDegrees}°).`;
        case "shot_diversity":
          return `Adds a ${values.shotType} shot for variety.`;
      }
    })
    .join(" ");
}

export function distributeBatchReferences<ReferenceChoice extends {
  id: string;
  shotType: string;
  reasons: VariantReason[];
}>(shortlists: readonly (readonly ReferenceChoice[])[], count: number) {
  const usage = new Map<string, number>();
  const products = shortlists.map((shortlist) => ({
    remaining: [...shortlist],
    selected: [] as ReferenceChoice[],
    shots: new Set<string>(),
  }));
  // Give products with fewer options priority in each round.
  const allocationOrder = [...products].sort((a, b) => a.remaining.length - b.remaining.length);
  for (let position = 0; position < count; position++) {
    for (const { remaining, selected, shots } of allocationOrder) {
      if (!remaining.length) continue;
      let best = 0;
      for (let index = 1; index < remaining.length; index++) {
        const candidate = remaining[index];
        const current = remaining[best];
        const candidateUsage = usage.get(candidate.id) ?? 0;
        const currentUsage = usage.get(current.id) ?? 0;
        if (
          candidateUsage < currentUsage ||
          (candidateUsage === currentUsage && shots.has(normalize(current.shotType)) &&
            !shots.has(normalize(candidate.shotType)))
        ) best = index;
      }
      const [choice] = remaining.splice(best, 1);
      const shot = normalize(choice.shotType);
      const reasons = choice.reasons.filter(({ code }) => code !== "shot_diversity");
      if (shots.size && !shots.has(shot)) {
        reasons.push({ code: "shot_diversity", values: { shotType: choice.shotType } });
      }
      selected.push({ ...choice, reasons });
      shots.add(shot);
      usage.set(choice.id, (usage.get(choice.id) ?? 0) + 1);
    }
  }
  return products.map(({ selected }) => selected);
}

export function planVariants(input: PlannerInput): VariantPlan {
  const {
    product,
    references,
    brand,
    categoryRule,
    allowedShotTypes,
    variantCount = 4,
  } = plannerInputSchema.parse(input);
  if (product.targetNeedsConfirmation) {
    return { variants: [], warning: { code: "target_confirmation_required" } };
  }

  const category = normalize(product.confirmedCategory);
  const ruleApplies = normalize(categoryRule.category) === category;
  const categoryShots = new Map(
    categoryRule.shots.map(({ shotType, allowedBodyPlacements, preferredProps }) => [
      normalize(shotType),
      {
        shotType,
        placements: tagSet(allowedBodyPlacements),
        preferredProps: tagSet(preferredProps),
      },
    ]),
  );
  const batchShots = allowedShotTypes && tagSet(allowedShotTypes);
  const productTags = tagSet(product.compatibilityTags);
  const productStyles = tagSet(product.styleTags);
  const productMoods = tagSet(product.moodTags);
  const brandMoods = tagSet(brand.mood);
  const brandPreferred = tagSet(brand.preferredTags);
  const brandAvoided = tagSet(brand.avoidedTags);

  const ranked = (ruleApplies ? references : [])
    .flatMap((reference) => {
      if (!tagSet(reference.categories).has(category)) return [];
      const { recipe } = reference;
      const shot = normalize(recipe.shotType);
      let shotRule = categoryShots.get(shot);
      const sourcePlacement = handChainSourcePlacements.get(shot);
      const handChainRule =
        !shotRule && category === "hand-chain" && sourcePlacement &&
        normalize(recipe.bodyPlacement ?? "") === sourcePlacement &&
        tagSet(recipe.sceneTags).has(handChainPlacementSceneTag)
          ? categoryShots.get("worn on back of hand")
          : undefined;
      shotRule ??= handChainRule;

      // One scene can use different shot labels in different tagged categories.
      if (!shotRule && shot === "hung on prop or bust" && !recipe.bodyPlacement) {
        const curvedShot = "draped over curved prop";
        if (
          (!batchShots || batchShots.has(curvedShot)) &&
          recipe.props?.some((prop) => /\bcurved\b/i.test(prop))
        ) {
          shotRule = categoryShots.get(curvedShot);
        }
        shotRule ??= categoryShots.get("draped on prop");
      }
      if (!shotRule) return [];

      const matchedShot = normalize(shotRule.shotType);
      const bodyPlacement = handChainRule ? "back of hand" : recipe.bodyPlacement;
      const recipeTags = [
        ...(recipe.styleTags ?? []),
        ...(recipe.moodTags ?? []),
        ...(recipe.sceneTags ?? []),
      ];
      if (
        (batchShots && !batchShots.has(matchedShot)) ||
        !matchesPlacement(bodyPlacement, shotRule.placements) ||
        recipe.requiredProductTags?.some((tag) => !productTags.has(normalize(tag))) ||
        matchingTags(recipe.excludedProductTags, productTags).length > 0 ||
        matchingTags(recipeTags, brandAvoided).length > 0
      ) {
        return [];
      }

      const styles = matchingTags(recipe.styleTags, productStyles);
      const moods = matchingTags(recipe.moodTags, productMoods);
      const preferredProps = matchingTags(
        [
          ...(recipe.props ?? []),
          ...(recipe.recolorSlots ?? [])
            .filter(({ kind, status }) => kind === "prop" && (status === undefined || status === "observed"))
            .map(({ surface }) => surface),
        ],
        shotRule.preferredProps,
      );
      const brandMood = matchingTags(recipe.moodTags, brandMoods);
      const brandTags = matchingTags(recipeTags, brandPreferred);
      const camera = cameraFit(product, reference);
      const shotType = matchedShot === shot ? recipe.shotType : shotRule.shotType;
      const plannedRecipe = matchedShot === shot ? recipe : {
        ...recipe,
        shotType,
        ...(handChainRule && {
          bodyPlacement,
          pose: [
            recipe.pose,
            "Frame the wrist and fingers of the same hand so the product's original connections across the back of the hand remain visible.",
          ].filter(Boolean).join(" "),
        }),
      };
      const reasons: VariantReason[] = [
        {
          code: "category_match",
          values: { category: product.confirmedCategory, shotType },
        },
      ];
      if (recipe.requiredProductTags?.length)
        reasons.push({ code: "product_features", values: { tags: recipe.requiredProductTags } });
      if (styles.length) reasons.push({ code: "product_style", values: { tags: styles } });
      if (moods.length) reasons.push({ code: "product_mood", values: { tags: moods } });
      if (preferredProps.length)
        reasons.push({ code: "category_prop_preference", values: { tags: preferredProps } });
      if (brandMood.length)
        reasons.push({ code: "brand_mood", values: { brand: brand.name, tags: brandMood } });
      if (brandTags.length)
        reasons.push({ code: "brand_preference", values: { brand: brand.name, tags: brandTags } });
      reasons.push(...camera.reasons);

      return [
        {
          reference: plannedRecipe === recipe ? reference : { ...reference, recipe: plannedRecipe },
          shot: matchedShot,
          reasons,
          score:
            styles.length +
            moods.length +
            preferredProps.length +
            brandMood.length +
            brandTags.length +
            camera.score -
            (reference.reviewFeedback && isHighRejection(reference.reviewFeedback)
              ? HIGH_REJECTION_SCORE_PENALTY
              : 0),
        },
      ];
    })
    .sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      if (a.reference.id < b.reference.id) return -1;
      if (a.reference.id > b.reference.id) return 1;
      return 0;
    });

  const uniqueReferences = new Set<string>();
  const usedShots = new Set<string>();
  const distinctShots: VariantPlan["variants"] = [];
  const repeatedShots: VariantPlan["variants"] = [];
  for (const { reference, shot, reasons } of ranked) {
    if (uniqueReferences.has(reference.id)) continue;
    uniqueReferences.add(reference.id);
    if (usedShots.has(shot)) {
      repeatedShots.push({ reference, reasons, whyPicked: renderVariantReasons(reasons) });
    } else {
      if (usedShots.size > 0)
        reasons.push({ code: "shot_diversity", values: { shotType: reference.recipe.shotType } });
      usedShots.add(shot);
      distinctShots.push({ reference, reasons, whyPicked: renderVariantReasons(reasons) });
      if (distinctShots.length === variantCount) break;
    }
  }

  const variants = [...distinctShots, ...repeatedShots].slice(0, variantCount);
  if (variants.length < variantCount) {
    return {
      variants,
      warning: {
        code: "insufficient_matches",
        requested: variantCount,
        available: variants.length,
      },
    };
  }
  return { variants };
}
