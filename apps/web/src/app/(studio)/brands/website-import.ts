import { parse } from "postcss";
import sharp from "sharp";
import { readBrandAsset } from "./asset-files";
import { publicWebsiteUrl, readPublicWebsite } from "./public-website";
import { visualWebsiteMood } from "./website-guide";
import { websiteLogoSchema, type WebsiteDraft } from "./website-import-types";
import { cleanText, readWebsiteMarkup } from "./website-markup";
import { readWebsiteStyles } from "./website-styles";

const moodSignals = {
  minimal: /\b(minimal(?:ist)?|understated|pared.back|clean lines)\b|بساطة|بسيط|بسيطة/iu,
  refined: /\b(elegant|refined|luxury|luxurious|sophisticated)\b|أنيق|أناقة|فاخر|فخامة/iu,
  modern: /\b(modern|contemporary)\b|عصري|عصرية|معاصر/iu,
  handcrafted: /\b(hand[ -]?(?:made|crafted)|artisanal|craftsmanship)\b|يدوي|حرفي/iu,
  natural: /\b(natural|organic|botanical|earthy)\b|طبيعي|طبيعية|عضوي/iu,
  bold: /\b(bold|statement piece|dramatic)\b|جريء|جريئة/iu,
  playful: /\b(playful|whimsical|joyful)\b|مرح|مرحة/iu,
  classic: /\b(classic|timeless|heritage|vintage)\b|كلاسيكي|كلاسيكية|تراث/iu,
};

const svgPaint =
  /^(?:fill|stroke|opacity|visibility|display|clip-path|clip-rule|stop|mask|color|font|letter-spacing|text-anchor)(?:-[a-z]+)*$/i;

function hasLocalSvgStyles(svg: string) {
  const outsideLocalRefs = svg.replace(/url\(\s*['"]?#[\w:.-]+['"]?\s*\)/gi, "");
  if (/[&\\]|@|(?:url|image(?:-set)?|src|cross-fade|paint|expression)\s*\(/i.test(outsideLocalRefs))
    return false;
  for (const [, css] of svg.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    const root = parse(css.trim().replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1"));
    if (
      root.nodes.some(
        (node) =>
          node.type !== "comment" &&
          (node.type !== "rule" ||
            node.nodes.some(
              (child) =>
                child.type !== "comment" && (child.type !== "decl" || !svgPaint.test(child.prop)),
            )),
      )
    )
      return false;
  }
  return true;
}

async function prepareLogo(bytes: Buffer, mime: string) {
  if (mime === "image/svg+xml") {
    const svg = bytes.toString("utf8");
    // Remote SVGs may only use local fragments. Do not pass a remote stylesheet or resource to the renderer.
    if (!hasLocalSvgStyles(svg)) return;
    const file = new File([new Uint8Array(bytes)], "website-logo.svg", { type: mime });
    if (!(await readBrandAsset("logo", file))) return;
  }
  const source = sharp(bytes, { failOn: "warning", limitInputPixels: 4_000_000 });
  const format = (await source.metadata()).format;
  const allowed = mime === "image/svg+xml" ? ["svg"] : ["png", "jpeg", "webp", "heif", "gif"];
  if (!format || !allowed.includes(format)) return;
  const png = await source
    .rotate()
    .resize(500, 280, { fit: "inside", withoutEnlargement: true })
    .png({ palette: true, colours: 256 })
    .toBuffer();
  const encoded = websiteLogoSchema.safeParse(png.toString("base64"));
  if (encoded.success) return encoded.data;
}

export async function inspectWebsite(
  url: URL,
  load = readPublicWebsite,
): Promise<WebsiteDraft | undefined> {
  const deadline = AbortSignal.timeout(12_000);
  const page = await load(url, "page", deadline);
  const markup = readWebsiteMarkup(page.bytes.toString("utf8"));
  const styleRequests = markup.styleLinks.slice(0, 6).map(async (href) => {
    const source = await load(
      publicWebsiteUrl(href, page.url),
      "style",
      AbortSignal.any([deadline, AbortSignal.timeout(3800)]),
    );
    return source.bytes.toString("utf8");
  });
  async function findLogo() {
    const candidates = [
      ...new Map(markup.logos.map((candidate) => [candidate.value, candidate])).values(),
    ].slice(0, 3);
    for (const candidate of candidates) {
      try {
        const image =
          candidate.kind === "svg"
            ? { bytes: Buffer.from(candidate.value), mime: "image/svg+xml" }
            : await load(
                publicWebsiteUrl(candidate.value, page.url),
                "logo",
                AbortSignal.any([deadline, AbortSignal.timeout(2600)]),
              );
        const logo = await prepareLogo(image.bytes, image.mime);
        if (logo) return logo;
      } catch {
        // A missing or unsupported logo leaves the rest of the draft available.
      }
    }
  }
  const [sheets, logo] = await Promise.all([Promise.allSettled(styleRequests), findLogo()]);
  const { palette, fonts } = readWebsiteStyles(
    [
      ...sheets.flatMap((result) => (result.status === "fulfilled" ? [result.value] : [])),
      ...markup.styles,
    ],
    markup.themeColor,
  );
  const evidence = `${markup.name} ${markup.heading} ${markup.description}`;
  const describedMood = (Object.keys(moodSignals) as (keyof typeof moodSignals)[])
    .filter((word) => moodSignals[word].test(evidence))
    .slice(0, 3);
  const mood = describedMood.length ? describedMood : visualWebsiteMood(palette);
  if (!markup.name && !markup.description && !logo && !Object.keys(palette).length && !fonts.length)
    return;
  return {
    source: page.url.hostname,
    name: markup.name || cleanText(page.url.hostname.replace(/^www\./, ""), 100),
    description: markup.description || undefined,
    palette,
    fonts,
    mood,
    declared: markup.declared,
    logo,
  };
}
