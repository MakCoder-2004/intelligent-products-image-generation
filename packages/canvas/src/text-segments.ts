import { visualOrder } from "./bidi-order.ts";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const arabic = /\p{Script=Arabic}/u;
const control = /^\p{Bidi_Control}+$/u;
const whitespace = /^\s/u;

export function visualSegments(text: string, direction: "ltr" | "rtl", letterSpacing: number) {
  const { indices, levels, mirrors } = visualOrder(text, direction);
  const positions = new Map(indices.map((logical, visual) => [logical, visual]));
  const runs: {
    text: string;
    level: number;
    order: number;
    mirrored: boolean;
    clusters: { text: string; order: number }[];
  }[] = [];
  for (const { segment, index } of graphemes.segment(text)) {
    if (control.test(segment)) continue;
    const level = levels[index];
    const mirror = mirrors.get(index);
    const order = positions.get(index)!;
    const previous = runs.at(-1);
    if (
      previous?.level === level &&
      !previous.mirrored &&
      !mirror &&
      whitespace.test(previous.text) === whitespace.test(segment)
    ) {
      previous.text += segment;
      previous.order = Math.min(previous.order, order);
      previous.clusters.push({ text: segment, order });
    } else {
      runs.push({
        text: mirror ? mirror + segment.slice(1) : segment,
        level,
        order,
        mirrored: Boolean(mirror),
        clusters: [{ text: segment, order }],
      });
    }
  }
  return runs
    .flatMap(({ text, level, mirrored, clusters, order }) => {
      // The shaper must see the complete Arabic run. Give mirrored punctuation its
      // own LTR segment so the canvas shaper does not mirror it a second time.
      const direction = !mirrored && level % 2 ? ("rtl" as const) : ("ltr" as const);
      const parts =
        letterSpacing && !mirrored && !arabic.test(text) && !whitespace.test(text)
          ? clusters
          : [{ text, order }];
      return parts.map((part) => ({ ...part, direction }));
    })
    .sort((a, b) => a.order - b.order)
    .map(({ text, direction }) => ({ text, direction }));
}
