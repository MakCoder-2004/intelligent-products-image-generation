import type { ProviderId } from "./types.ts";

export function variantCostByProvider(
  imageProvider: ProviderId,
  visionProvider: ProviderId,
  imageMicros: number,
  qcMicros: number,
): [ProviderId, number][] {
  return imageProvider === visionProvider
    ? [[imageProvider, imageMicros + qcMicros]]
    : [[imageProvider, imageMicros], [visionProvider, qcMicros]];
}
