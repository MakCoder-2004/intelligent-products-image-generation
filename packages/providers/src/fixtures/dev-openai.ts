import { createOpenAIProvider } from "../openai.ts";
import type { ProviderSettings } from "../types.ts";
import fixtures from "./openai-responses.json" with { type: "json" };

export function createDevOpenAIProvider(settings: ProviderSettings, visionResult: unknown) {
  return createOpenAIProvider(settings, {}, async (url) => {
    if (!String(url).endsWith("/responses")) return Response.json(fixtures.image);
    return Response.json({
      ...fixtures.vision,
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: JSON.stringify(visionResult) }],
        },
      ],
    });
  });
}
