export function afterVariantQc(passed: boolean, regenerated: boolean) {
  if (!passed && !regenerated) return "regenerate";
  return passed ? "review" : "flagged";
}
