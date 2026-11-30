import { z } from "zod";
import type { ProviderCallContext, ProviderImage, VisionProvider } from "./types.ts";

export const productBoxSchema = z
  .strictObject({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().gt(0).max(1),
    height: z.number().gt(0).max(1),
  })
  .refine(
    ({ x, y, width, height }) => x + width <= 1 && y + height <= 1,
    "The product box must be inside the image",
  );

export type ProductBox = z.infer<typeof productBoxSchema>;
export const locateProductPrompt = "Locate the target jewelry in this image.";

export function locateProduct(
  provider: VisionProvider,
  image: ProviderImage,
  context: ProviderCallContext,
) {
  return provider.analyze(
    {
      images: [image],
      prompt: `${locateProductPrompt} Return one tight rectangle enclosing every visible part of the jewelry, including its chain, setting and stones. Use fractions of the full image: x and y from the top-left corner, width and height relative to the image dimensions. If the jewelry cannot be isolated confidently, enclose the entire image. Ignore people, props, shadows and background.`,
      schema: productBoxSchema,
    },
    context,
  );
}
