import { parse, serializeOuter, type DefaultTreeAdapterTypes } from "parse5";
import { z } from "zod";
import type { DeclaredWebsiteGuide } from "./website-import-types";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

export const cleanText = (value: string, max: number) =>
  value.replace(/\s+/gu, " ").trim().slice(0, max);

function textOf(node: Node) {
  return "childNodes" in node
    ? node.childNodes
        .filter((child): child is DefaultTreeAdapterTypes.TextNode => child.nodeName === "#text")
        .map(({ value }) => value)
        .join(" ")
    : "";
}

const metadataSchema = z.object({
  "@type": z.union([z.string(), z.array(z.string())]).optional(),
  name: z.string().optional(),
  description: z.string().optional(),
  logo: z
    .union([z.string(), z.object({ url: z.string() }), z.object({ contentUrl: z.string() })])
    .optional(),
});

function organizationData(raw: string) {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return [];
  }
  const entries = Array.isArray(decoded) ? decoded : [decoded];
  return entries.flatMap((entry: unknown) => {
    const graph = z.object({ "@graph": z.array(z.unknown()) }).safeParse(entry);
    return (graph.success ? graph.data["@graph"] : [entry]).slice(0, 60).flatMap((item) => {
      const parsed = metadataSchema.safeParse(item);
      if (!parsed.success) return [];
      const types = [parsed.data["@type"]].flat();
      return types.some(
        (type) =>
          type &&
          /(?:^|\/)(?:Organization|Store|OnlineStore|JewelryStore|LocalBusiness|Brand)$/i.test(
            type,
          ),
      )
        ? [parsed.data]
        : [];
    });
  });
}

function descendants(node: Node, maxNodes: number) {
  const stack = [node];
  const chunks: string[] = [];
  for (let count = 0; stack.length && count < maxNodes; count++) {
    const child = stack.pop()!;
    if (child.nodeName === "#text" && "value" in child) chunks.push(child.value);
    else if ("childNodes" in child) {
      for (let i = child.childNodes.length - 1; i >= 0; i--) stack.push(child.childNodes[i]);
    }
  }
  return cleanText(chunks.join(" "), 450);
}

const declaredKeys = {
  "brand:mood": "mood",
  "brand:do": "doRules",
  "brand:dont": "dontRules",
  "brand:don’t": "dontRules",
} as const;

function addGuidance(guide: DeclaredWebsiteGuide, key: keyof DeclaredWebsiteGuide, text: string) {
  const limit = key === "mood" ? 48 : 240;
  const pieces = (key === "mood" ? text.split(/[,،;\n]/) : [text]).map((part) =>
    cleanText(part, limit),
  );
  for (const piece of pieces) {
    if (piece && guide[key].length < 6 && !guide[key].includes(piece)) guide[key].push(piece);
  }
}

function readGuidanceBlock(root: Node, guide: DeclaredWebsiteGuide) {
  const stack = [root];
  let key: keyof DeclaredWebsiteGuide | undefined;
  for (let count = 0; stack.length && count < 300; count++) {
    const node = stack.pop()!;
    if ("tagName" in node && /^h[1-6]$/.test(node.tagName)) {
      const label = descendants(node, 40).toLowerCase().replace(/[’]/g, "'").replace(/:$/, "");
      key = /^(?:do|do's|recommended|استخدم|افعل)$/.test(label)
        ? "doRules"
        : /^(?:don't|don'ts|avoid|تجنّب|تجنب)$/.test(label)
          ? "dontRules"
          : /^(?:mood|brand mood|الطابع)$/.test(label)
            ? "mood"
            : undefined;
    } else if (key && "tagName" in node && ["li", "p"].includes(node.tagName)) {
      addGuidance(guide, key, descendants(node, 60));
      continue;
    }
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
    }
  }
}

type Logo = { kind: "url" | "svg"; value: string; rank: number };

export function readWebsiteMarkup(html: string) {
  const metadata = new Map<string, string>();
  const styles: string[] = [];
  const styleLinks: string[] = [];
  const logos: Logo[] = [];
  const declared: DeclaredWebsiteGuide = { mood: [], doRules: [], dontRules: [] };
  let guidanceBlocks = 0;
  const stack: { node: Node; brand: boolean; header: boolean }[] = [
    { node: parse(html), brand: false, header: false },
  ];
  let title = "";
  let heading = "";
  let organizationName = "";
  let organizationDescription = "";
  while (stack.length) {
    const { node, brand, header } = stack.pop()!;
    const element = ("tagName" in node ? node : undefined) as Element | undefined;
    const tag = element?.tagName;
    const attr = (name: string) => element?.attrs.find((entry) => entry.name === name)?.value;
    const marker = [
      attr("id"),
      attr("class"),
      attr("itemprop"),
      attr("aria-label"),
      attr("data-testid"),
      attr("data-test"),
    ].join(" ");
    const isBrand =
      brand ||
      /(?:^|[\s_-])(?:logo|brandmark|site-branding)(?:$|[\s_-])|(?:Header|Brand|Site)Logo|Logo(?:Mark|Wrapper|Image)/i.test(
        marker,
      );
    const isHeader = header || tag === "header" || attr("role") === "banner";
    if (
      guidanceBlocks < 3 &&
      /(?:^|[\s_-])(?:brand|visual|photography)[_-](?:style[_-])?guidelines?(?:$|[\s_-])/i.test(
        marker,
      )
    ) {
      guidanceBlocks++;
      readGuidanceBlock(node, declared);
    }
    if ("childNodes" in node && tag !== "svg") {
      for (let i = node.childNodes.length - 1; i >= 0; i--) {
        stack.push({ node: node.childNodes[i], brand: isBrand, header: isHeader });
      }
    }
    switch (tag) {
      case "title":
        title ||= textOf(node);
        break;
      case "h1":
        heading ||= descendants(node, 100);
        break;
      case "meta": {
        const key = (attr("property") ?? attr("name") ?? attr("itemprop"))?.toLowerCase();
        const content = attr("content");
        if (key && content && !metadata.has(key)) metadata.set(key, content);
        if (key && content && Object.hasOwn(declaredKeys, key)) {
          addGuidance(declared, declaredKeys[key as keyof typeof declaredKeys], content);
        }
        break;
      }
      case "script": {
        if (attr("type") !== "application/ld+json") break;
        for (const entry of organizationData(textOf(node))) {
          organizationName ||= entry.name ?? "";
          organizationDescription ||= entry.description ?? "";
          const logo = entry.logo;
          const value =
            typeof logo === "string" ? logo : logo && ("url" in logo ? logo.url : logo.contentUrl);
          if (value) logos.push({ kind: "url", value, rank: 10 });
        }
        break;
      }
      case "style":
        if (styles.length < 24) styles.push(textOf(node));
        break;
      case "link": {
        const href = attr("href");
        if (!href) break;
        const rel = (attr("rel") ?? "").toLowerCase().split(/\s+/);
        if (rel.includes("stylesheet") || (rel.includes("preload") && attr("as") === "style")) {
          if (styleLinks.length < 12) styleLinks.push(href);
        }
        break;
      }
      case "img": {
        const candidates = [
          attr("data-src"),
          attr("src"),
          attr("srcset")
            ?.trim()
            .split(/[\s,]+/)[0],
        ];
        const value = candidates.find((url) => url && !url.startsWith("data:"));
        const identified =
          isBrand ||
          /\blogo\b|شعار/i.test(attr("alt") ?? "") ||
          (isHeader && /\blogo\b/i.test(value ?? ""));
        if (value && identified) logos.push({ kind: "url", value, rank: isHeader ? 9 : 6 });
        break;
      }
      case "svg": {
        if (element && isBrand && isHeader && logos.length < 12) {
          const serialized = serializeOuter(element);
          const value = attr("xmlns")
            ? serialized
            : serialized.replace(/^<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"');
          if (value.length <= 64 * 1024) logos.push({ kind: "svg", value, rank: 8 });
        }
        break;
      }
    }
    const inlineStyle = attr("style");
    if (inlineStyle && styles.length < 24) styles.push(`${tag ?? "*"}{${inlineStyle}}`);
  }
  const logo = metadata.get("og:logo") ?? metadata.get("logo");
  if (logo) logos.push({ kind: "url", value: logo, rank: 10 });
  const name =
    organizationName ||
    metadata.get("og:site_name") ||
    metadata.get("application-name") ||
    (metadata.get("og:title") ?? title).split(/\s[|·–—-]\s/)[0];
  return {
    name: cleanText(name, 100),
    declared,
    description: cleanText(
      organizationDescription ||
        metadata.get("og:description") ||
        metadata.get("description") ||
        heading,
      420,
    ),
    heading,
    themeColor: metadata.get("theme-color"),
    styles,
    styleLinks: Array.from(new Set(styleLinks)),
    logos: logos.sort((a, b) => b.rank - a.rank),
  };
}
