import { describe, expect, it } from "vitest";
import { composePrompt, planVariants } from "../index.ts";
import type { PromptInput, StyleRecipe } from "../index.ts";

const brandStyleNotesLabel =
  "Brand style notes (apply only to lighting, framing and surfaces already present in the reference; never add surfaces, props, fabric or extra jewelry)";

const input: PromptInput = {
  provider: "openai",
  product: {
    id: "product",
    confirmedCategory: "chain bracelet",
    description: "A chain bracelet with an oval centerpiece",
    evidence: ["The centerpiece and clasp are connected"],
    uncertainties: ["The underside setting is obscured"],
    shape: "oval centerpiece",
    chainType: "cable chain",
    metalColor: "silver tone",
    setting: "bezel",
    stones: [{ description: "center stone", count: 1, cut: "cabochon", color: "milky white" }],
  },
  variant: {
    whyPicked: "Compatible macro composition with a quiet mood",
    reference: {
      id: "reference",
      categories: ["chain bracelet"],
      recipe: {
        shotType: "macro",
        composition: "Tight framing at a shallow angle",
        lighting: "Raking side light",
        preserveMaterials: ["uncoated stone"],
        recolorSlots: [
          {
            kind: "background",
            surface: "backdrop wall",
            material: "matte plaster",
            paletteSlot: "neutral",
          },
          { kind: "prop", surface: "display stand", paletteSlot: "accent" },
        ],
      },
    },
  },
  brand: {
    name: "Quiet Studio",
    palette: { neutral: "warm gray", primary: "ember red" },
    mood: ["quiet"],
    do: ["Use soft shadow edges"],
    dont: ["Avoid harsh reflections"],
    preserveMaterials: ["brushed metal"],
  },
};

function withRecipe(recipe: Partial<StyleRecipe>): PromptInput["variant"] {
  const { variant } = input;
  return {
    ...variant,
    reference: { ...variant.reference, recipe: { ...variant.reference.recipe, ...recipe } },
  };
}

describe("composePrompt", () => {
  it("keeps the tuned evaluation instructions behind an explicit prompt profile", () => {
    const standard = composePrompt(input);
    const tuned = composePrompt(input, "evaluation-tuned");
    expect(standard).toBe(composePrompt(input, "standard"));
    for (const instruction of ["substitute a denser link pattern", "material's visible base color"]) {
      expect(standard).not.toContain(instruction);
      expect(tuned).toContain(instruction);
    }
  });

  it("states when no stones are visible and leaves unknown stone details uncertain", () => {
    const empty = composePrompt({ ...input, product: { ...input.product, stones: [] } });
    const unknown = composePrompt({ ...input, product: { ...input.product, stones: undefined } });
    expect(empty).toContain("Stones: No stones visible.");
    expect(unknown).not.toContain("No stones visible");
    expect(unknown).toContain("Do not guess hidden features or unknown stone counts");
  });

  it.each(["openai", "codex"] as const)(
    "retains fidelity, uncertainty and output constraints for %s",
    (provider) => {
      const prompt = composePrompt({ ...input, provider });
      for (const line of [
        "Never change the product's stones, shape, geometry, setting, chain type, metal color or stone colors",
        "Preserve stone count and cut where known",
        "Keep skin unchanged",
        "Do not invent fabric or props",
        "4:5 portrait with no text, no logos, and no extra jewelry",
        "The centerpiece and clasp are connected",
        "Uncertain observations (do not treat as facts): The underside setting is obscured",
        "Do not guess hidden features or unknown stone counts",
        input.variant.whyPicked,
        "count: 1, cut: cabochon, color: milky white",
      ])
        expect(prompt).toContain(line);
      expect(prompt.includes("$imagegen")).toBe(provider === "codex");
      expect(composePrompt(structuredClone({ ...input, provider }))).toBe(prompt);
    },
  );

  it("uses different restrained color treatments across a product's variants", () => {
    const brand = {
      ...input.brand,
      palette: { primary: "#C2306F", accent: "#FAF6F0", neutral: "#3A1F2B", secondary: "#FDE4EE" },
    };
    const [first, second, third, fourth, fifth] = [1, 2, 3, 4, 5].map((batchColorPosition) =>
      composePrompt({ ...input, brand, batchColorPosition }),
    );
    expect(first).toContain("existing backdrop wall (background) to #C2306F");
    expect(second).toContain("existing display stand (prop) to #FAF6F0");
    expect(third).toContain("Keep all existing scene colors unchanged");
    expect(third).not.toContain("Recolor the existing");
    expect(fourth).toContain("existing backdrop wall (background) to #3A1F2B");
    expect(fifth).toContain("to #FDE4EE");
    for (const prompt of [first, second, fourth, fifth]) {
      expect(prompt.match(/Recolor the existing /g)).toHaveLength(1);
      expect(prompt).toContain("Keep other surface colors unchanged");
      expect(prompt).toContain("Metal color: silver tone");
    }
  });

  it("deduplicates palette colors and preserves natural colors with no eligible surface", () => {
    const palette = { primary: "#AABBCC", accent: "#aabbcc" };
    const brand = { ...input.brand, palette };
    const variant = withRecipe({ recolorSlots: [
      { kind: "background", surface: "wall", paletteSlot: "primary", status: "observed" },
      { kind: "prop", surface: "stand", paletteSlot: "accent", status: "uncertain" },
    ] });
    const first = composePrompt({ ...input, brand, variant, batchColorPosition: 1 });
    expect(first).toContain("existing wall (background) to #AABBCC");
    expect(first).not.toContain("existing stand (prop)");
    expect(composePrompt({ ...input, brand, variant, batchColorPosition: 2 }))
      .toContain("Keep all existing scene colors unchanged");
    expect(composePrompt({
      ...input, brand, batchColorPosition: 1,
      variant: withRecipe({ recolorSlots: [{ kind: "prop", surface: "stand", paletteSlot: "accent", status: "absent" }] }),
    })).not.toContain("Recolor the existing");
  });

  it("adapts the palette and mood on a brand-only swap and retains product facts", () => {
    const first = composePrompt(input);
    const second = composePrompt({
      ...input,
      brand: {
        ...input.brand,
        name: "Bright Studio",
        palette: { neutral: "pale sage", accent: "dusk blue" },
        mood: ["playful"],
        do: ["Add a velvet backdrop"],
      },
    });
    expect(first).toContain("existing backdrop wall (background) to warm gray");
    expect(first).not.toContain("ember red");
    expect(first).not.toContain("display stand");
    expect(second).toContain("existing backdrop wall (background) to pale sage");
    expect(second).toContain("existing display stand (prop) to dusk blue");
    expect(second).toContain("Brand mood: playful");
    expect(second).toContain(`${brandStyleNotesLabel}: Add a velvet backdrop`);
    expect(second).not.toContain("warm gray");
    for (const prompt of [first, second]) {
      expect(prompt).toContain("Shape: oval centerpiece");
      expect(prompt).toContain("Setting: bezel");
      expect(prompt).toContain("Chain type: cable chain");
      expect(prompt).toContain("Metal color: silver tone");
      expect(prompt).toContain("center stone, count: 1, cut: cabochon, color: milky white");
      expect(prompt).toContain("uncoated stone, brushed metal, backdrop wall (matte plaster)");
    }
  });

  it.each([
    {
      rule: "do" as const,
      rules: ["Use gentle highlights", "Keep framing airy"],
      label: brandStyleNotesLabel,
      original: "Use soft shadow edges",
    },
    {
      rule: "dont" as const,
      rules: ["Harsh shadows", "Busy framing"],
      label: "Avoid",
      original: "Avoid harsh reflections",
    },
  ])("adapts the prompt when only brand $rule rules change", ({ rule, rules, label, original }) => {
    const first = composePrompt(input);
    const second = composePrompt({ ...input, brand: { ...input.brand, [rule]: rules } });
    expect(second).not.toBe(first);
    expect(first).toContain(`${label}: ${original}`);
    expect(second).toContain(`${label}: ${rules.join(", ")}`);
    expect(second).not.toContain(original);
  });

  it.each<{ name: string; change: Partial<PromptInput>; expected: string; removed: string }>([
    {
      name: "product observations",
      change: {
        product: {
          ...input.product,
          description: "A bracelet with a square centerpiece",
          stones: [{ color: "smoky quartz" }],
        },
      },
      expected: "color: smoky quartz",
      removed: "count: 1, cut: cabochon",
    },
    {
      name: "reference recipe",
      change: {
        variant: withRecipe({
          lighting: "Diffuse overhead light",
          pose: "Bracelet resting in a gentle arc",
        }),
      },
      expected: "Lighting: Diffuse overhead light",
      removed: "Raking side light",
    },
  ])("adapts the prompt when only $name change", ({ change, expected, removed }) => {
    const prompt = composePrompt({ ...input, ...change });
    expect(prompt).toContain(expected);
    expect(prompt).not.toContain(removed);
  });

  it.each<{ name: string; recolorSlots: StyleRecipe["recolorSlots"] }>([
    { name: "absent slots", recolorSlots: undefined },
    { name: "empty slots", recolorSlots: [] },
    {
      name: "a slot without a palette color",
      recolorSlots: [{ kind: "prop", surface: "display stand", paletteSlot: "accent" }],
    },
  ])("emits no new scene instructions with $name", ({ recolorSlots }) => {
    const prompt = composePrompt({
      ...input,
      brand: {
        ...input.brand,
        do: ["Add a velvet backdrop"],
        dont: ["Never leave the scene without a display pedestal"],
      },
      variant: withRecipe({ recolorSlots }),
    });
    expect(prompt).not.toMatch(
      /Recolor the existing|warm gray|ember red|backdrop wall|display stand/,
    );
    const lines = prompt.split("\n");
    expect(lines.filter((line) => line.includes("velvet backdrop"))).toEqual([
      `${brandStyleNotesLabel}: Add a velvet backdrop`,
    ]);
    expect(lines).not.toContain("Add a velvet backdrop");
    expect(lines.filter((line) => line.includes("display pedestal"))).toEqual([
      "Avoid: Never leave the scene without a display pedestal",
    ]);
    expect(prompt).toContain("Keep all existing scene colors unchanged");
    expect(prompt).toContain("Do not add new surfaces");
    expect(prompt).toContain(
      "These preservation and scene constraints take priority over recipe and brand directions",
    );
    expect(prompt).toContain("Brand mood: quiet");
  });

  it.each(["macro", "plinth"])("includes the planned explanation for a %s shot", (shotType) => {
    const { product, brand } = input;
    const { variants } = planVariants({
      product,
      brand,
      references: [withRecipe({ shotType }).reference],
      categoryRule: {
        category: product.confirmedCategory,
        shots: [{ shotType }],
      },
      variantCount: 1,
    });
    const variant = variants[0];
    expect(composePrompt({ ...input, variant })).toContain(
      `Why this reference was selected: Matches the confirmed category chain bracelet and its allowed ${shotType} shot.`,
    );
  });

  it("rejects a product that still needs subject confirmation", () => {
    expect(() =>
      composePrompt({ ...input, product: { ...input.product, targetNeedsConfirmation: true } }),
    ).toThrow("Confirm the target jewelry");
  });
});
