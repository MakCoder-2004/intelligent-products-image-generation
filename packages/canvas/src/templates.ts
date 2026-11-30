import { z } from "zod";
import { baseImageGeometry } from "./base-image.ts";
import { availableFormats, safeArea } from "./formats.ts";
import { layerLayout, localDelta, unionBounds, type Bounds } from "./layout.ts";
import { renderedLayerBounds } from "./render.ts";
import {
  allLayers,
  canvasDocumentSchema,
  canvasFormatId,
  canvasTemplateSnapshotSchema,
  type CanvasDocument,
  type CanvasLayer,
  type CanvasSize,
  type CanvasSnapshot,
} from "./schema.ts";

export const templateFields = ["productName", "price", "sku", "category"] as const;
export const templateLocaleSchema = z.enum(["ar", "en"]);
export const placeholderBindingSchema = z.strictObject({
  layerId: z.string().min(1).max(100),
  field: z.enum(templateFields),
  locale: templateLocaleSchema,
  hideGroupId: z.string().min(1).max(100).optional(),
});
export type PlaceholderBinding = z.infer<typeof placeholderBindingSchema>;
export type TemplateLocale = z.infer<typeof templateLocaleSchema>;

function badgeGroups(layers: CanvasLayer[]) {
  const groups = new Map<string, string>();
  for (const layer of allLayers(layers)) {
    if (layer.type !== "group" || layer.children.length < 2) continue;
    const label = layer.children.find((child) => child.type === "text");
    if (label && layer.children.every((child) => child === label || child.type === "shape")) {
      groups.set(label.id, layer.id);
    }
  }
  return groups;
}

const templateFormat = z
  .strictObject({
    snapshot: canvasTemplateSnapshotSchema,
    bindings: z.array(placeholderBindingSchema).max(100),
  })
  .refine(({ snapshot, bindings }) => {
    const text = new Set(
      allLayers(snapshot.layers)
        .filter(({ type }) => type === "text")
        .map(({ id }) => id),
    );
    const badges = badgeGroups(snapshot.layers);
    return (
      new Set(bindings.map(({ layerId }) => layerId)).size === bindings.length &&
      bindings.every(({ layerId, hideGroupId }) =>
        text.has(layerId) && (!hideGroupId || badges.get(layerId) === hideGroupId),
      )
    );
  }, "Bindings must reference distinct text layers and their own badge groups")
  .transform(({ snapshot, bindings }) => {
    const badges = badgeGroups(snapshot.layers);
    return { snapshot, bindings: bindings.map((binding) => {
      const group = badges.get(binding.layerId);
      return group ? { ...binding, hideGroupId: group } : binding;
    }) };
  });

export const templateDocumentSchema = z
  .strictObject({
    version: z.literal(1),
    formats: z.array(templateFormat).min(1),
  })
  .refine(
    ({ formats }) =>
      new Set(formats.map(({ snapshot }) => canvasFormatId(snapshot.size))).size === formats.length,
    "Template formats must have unique dimensions",
  );
export type TemplateDocument = z.infer<typeof templateDocumentSchema>;
export type TemplateBindings = Record<string, PlaceholderBinding[]>;

export function migrateTemplate(input: unknown): TemplateDocument {
  const { version } = z.object({ version: z.number().int() }).parse(input);
  if (version === 1) return templateDocumentSchema.parse(input);
  throw new Error(`Unsupported canvas template version: ${version}`);
}

export function createTemplate(document: CanvasDocument, bindings: TemplateBindings) {
  return migrateTemplate({
    version: 1,
    formats: availableFormats(document).map(({ baseImage, ...snapshot }) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Templates retain styling without the source image key.
      const { key: _key, ...baseStyle } = baseImage;
      return {
        snapshot: { ...snapshot, baseImage: baseStyle },
        bindings: bindings[canvasFormatId(snapshot.size)] ?? [],
      };
    }),
  });
}

export type TemplateProduct = {
  nameAr?: string | null;
  nameEn?: string | null;
  price?: string | null;
  currency?: string | null;
  sku?: string | null;
  category?: { nameAr: string; nameEn: string } | null;
};

export type TemplateImage = { size: CanvasSize; box: Bounds };

export function placeholderValue({ field, locale }: PlaceholderBinding, product: TemplateProduct) {
  switch (field) {
    case "productName":
      return (locale === "ar" ? product.nameAr : product.nameEn)?.trim() || undefined;
    case "category":
      return (
        (locale === "ar" ? product.category?.nameAr : product.category?.nameEn)?.trim() || undefined
      );
    case "sku":
      return product.sku?.trim() || undefined;
    case "price": {
      if (product.price == null || !product.price.trim() || !Number.isFinite(Number(product.price)))
        return;
      const currency =
        product.currency && /^[a-z]{3}$/i.test(product.currency) ? product.currency : undefined;
      return new Intl.NumberFormat(
        locale,
        currency
          ? { style: "currency", currency }
          : {
              maximumFractionDigits: 6,
            },
      ).format(Number(product.price));
    }
  }
}

export function fillTemplate(
  template: TemplateDocument,
  key: string,
  product: TemplateProduct,
  image?: TemplateImage,
): CanvasDocument {
  const [primary, ...formats] = template.formats.map(({ snapshot, bindings }) => {
    const byId = new Map(bindings.map((binding) => [binding.layerId, {
      binding, value: placeholderValue(binding, product),
    }]));
    const emptyGroups = new Set(bindings.flatMap(({ hideGroupId, layerId }) =>
      hideGroupId && byId.get(layerId)?.value === undefined ? [hideGroupId] : [],
    ));
    function fill(layer: CanvasLayer): CanvasLayer {
      if (layer.type === "group") {
        return { ...layer, children: layer.children.map(fill),
          ...(emptyGroups.has(layer.id) && { hidden: true }) };
      }
      const entry = byId.get(layer.id);
      if (layer.type !== "text" || !entry) return layer;
      return entry.value === undefined
        ? { ...layer, text: "", hidden: true }
        : { ...layer, text: entry.value, direction: entry.binding.locale === "ar" ? "rtl" : "ltr" };
    }
    return {
      ...snapshot,
      baseImage: { ...snapshot.baseImage, key },
      layers: snapshot.layers.map(fill),
    };
  });
  const document = canvasDocumentSchema.parse({ ...primary, version: 1, formats });
  return image ? positionTemplate(document, image) : document;
}

export function positionTemplate(document: CanvasDocument, image: TemplateImage): CanvasDocument {
  const [primary, ...formats] = availableFormats(document).map((snapshot) => ({
    ...snapshot,
    layers: placeTemplateLayers(snapshot, imageBoxOnCanvas(snapshot, image.size, image.box)),
  }));
  return { ...primary, version: document.version, formats };
}

function imageBoxOnCanvas(snapshot: CanvasSnapshot, source: CanvasSize, box: Bounds) {
  const { size, baseImage: base } = snapshot;
  const { crop } = base;
  const x0 = Math.max(box.x, crop.x);
  const y0 = Math.max(box.y, crop.y);
  const x1 = Math.min(box.x + box.width, crop.x + crop.width);
  const y1 = Math.min(box.y + box.height, crop.y + crop.height);
  if (x1 <= x0 || y1 <= y0) return;
  const position = baseImageGeometry(size, source, base);
  const angle = (base.rotation * Math.PI) / 180;
  return unionBounds(
    [x0, x1].flatMap((x) =>
      [y0, y1].map((y) => {
        const dx = ((x - crop.x) / crop.width - 0.5) * position.width * (base.flipX ? -1 : 1);
        const dy = ((y - crop.y) / crop.height - 0.5) * position.height * (base.flipY ? -1 : 1);
        return {
          x: position.x + dx * Math.cos(angle) - dy * Math.sin(angle),
          y: position.y + dx * Math.sin(angle) + dy * Math.cos(angle),
          width: 0,
          height: 0,
        };
      }),
    ),
  );
}

export function placeTemplateLayers(
  snapshot: CanvasSnapshot,
  product?: Bounds,
): CanvasLayer[] {
  const { size, layers } = snapshot;
  if (!product) return layers;
  const safe = safeArea(size);
  const margin = Math.min(size.width, size.height) * 0.03;
  const padded = {
    x: product.x - margin, y: product.y - margin,
    width: product.width + 2 * margin, height: product.height + 2 * margin,
  };
  const rendered = renderedLayerBounds(snapshot);
  const layout = layerLayout(layers, size);
  const occupied: Bounds[] = [padded];
  const moving = new Set<string>();
  const splitGroup = (item: CanvasLayer) =>
    item.type === "group" && allLayers(item.children).some(({ type }) => type === "effect");

  function intersectsProduct(item: CanvasLayer): boolean {
    if (item.type === "group") return item.children.some(intersectsProduct);
    const box = rendered.get(item.id);
    return !!box && overlaps(box, padded);
  }

  function reserve(item: CanvasLayer) {
    const box = rendered.get(item.id);
    if (!box || !box.width || !box.height) return;
    if (item.type === "group" && splitGroup(item)) item.children.forEach(reserve);
    else if (intersectsProduct(item)) moving.add(item.id);
    else occupied.push(box);
  }
  layers.forEach(reserve);

  function place(item: CanvasLayer): CanvasLayer {
    const box = rendered.get(item.id);
    if (!box) return item;
    if (item.type === "group" && splitGroup(item)) {
      return { ...item, children: item.children.map(place) };
    }
    if (!moving.has(item.id)) return item;
    const { parent } = layout.get(item.id)!;
    const endX = safe.x + safe.width - box.width;
    const endY = safe.y + safe.height - box.height;
    if (endX < safe.x || endY < safe.y) return { ...item, hidden: true };
    // The closest free position keeps its original coordinate or touches a safe
    // edge or an obstacle on each axis.
    const xs = [box.x, safe.x, endX, ...occupied.flatMap((other) => [
      other.x - box.width, other.x + other.width,
    ])];
    const ys = [box.y, safe.y, endY, ...occupied.flatMap((other) => [
      other.y - box.height, other.y + other.height,
    ])];
    let nearest: { box: Bounds; x: number; y: number; distance: number } | undefined;
    for (const x of xs) {
      if (x < safe.x || x > endX) continue;
      for (const y of ys) {
        if (y < safe.y || y > endY) continue;
        const delta = { x: x - box.x, y: y - box.y };
        const distance = delta.x ** 2 + delta.y ** 2;
        if (nearest && nearest.distance <= distance) continue;
        const destination = { ...box, x, y };
        if (occupied.some((other) => overlaps(destination, other))) continue;
        const local = localDelta(delta, parent, size);
        const next = { x: item.x + local.x, y: item.y + local.y };
        if (Math.abs(next.x) > 4 || Math.abs(next.y) > 4) continue;
        nearest = { ...next, box: destination, distance };
      }
    }
    if (!nearest) return { ...item, hidden: true };
    occupied.push(nearest.box);
    return { ...item, x: nearest.x, y: nearest.y };
  }
  return layers.map(place);
}

function overlaps(a: Bounds, b: Bounds) {
  const epsilon = 1e-6;
  return a.x + a.width > b.x + epsilon && b.x + b.width > a.x + epsilon &&
    a.y + a.height > b.y + epsilon && b.y + b.height > a.y + epsilon;
}
