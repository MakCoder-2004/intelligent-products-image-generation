import bidiFactory from "bidi-js";

const bidi = bidiFactory();

export function visualOrder(text: string, direction: "ltr" | "rtl") {
  const embedding = bidi.getEmbeddingLevels(text, direction);
  return {
    indices: bidi.getReorderedIndices(text, embedding),
    levels: embedding.levels,
    mirrors: bidi.getMirroredCharactersMap(text, embedding.levels),
  };
}
