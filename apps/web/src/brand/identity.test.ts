import { describe, expect, it } from "vitest";
import { toBrandIdentity } from "@ipig/db";

describe("toBrandIdentity", () => {
  it("carries the stored palette and both kinds of rules into the generation contract", () => {
    expect(
      toBrandIdentity({
        name: "Kite",
        palette: { primary: "#203040", accent: "#FF6600" },
        moodWords: ["soft"],
        doRules: ["diffuse the lighting"],
        dontRules: ["avoid glare"],
      }),
    ).toEqual({
      name: "Kite",
      palette: { primary: "#203040", accent: "#FF6600" },
      mood: ["soft"],
      do: ["diffuse the lighting"],
      dont: ["avoid glare"],
    });
  });
});
