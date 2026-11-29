import { composePose, type Point } from "@ipig/canvas/layout";
import {
  canvasLayerSchema,
  isHidden,
  type CanvasDocument,
  type CanvasLayer,
} from "@ipig/canvas/schema";

export function editList(
  layers: CanvasLayer[],
  parentId: string | undefined,
  change: (items: CanvasLayer[]) => CanvasLayer[],
): CanvasLayer[] {
  if (!parentId) return change(layers);
  const next = layers.map((item) => {
    if (item.type !== "group" || item.locked || isHidden(item)) return item;
    const children =
      item.id === parentId ? change(item.children) : editList(item.children, parentId, change);
    return children === item.children ? item : { ...item, children };
  });
  return next.every((item, index) => item === layers[index]) ? layers : next;
}

export function updateLayers(
  items: CanvasLayer[],
  change: (item: CanvasLayer) => CanvasLayer | null,
): CanvasLayer[] {
  const result = items.flatMap((item) => {
    const next = change(item);
    if (!next) return [];
    if (next.type !== "group" || next.locked || isHidden(next)) return [next];
    const children = updateLayers(next.children, change);
    return !children.length ? [] : [children === next.children ? next : { ...next, children }];
  });
  return result.length === items.length && result.every((item, index) => item === items[index])
    ? items
    : result;
}

export const containsLock = (item: CanvasLayer): boolean =>
  item.locked || (item.type === "group" && item.children.some(containsLock));

export function indexLayers(items: CanvasLayer[]) {
  const index = new Map<string, { item: CanvasLayer; blocked: boolean; parentId?: string }>();
  function visit(layers: CanvasLayer[], blocked: boolean, parentId?: string) {
    for (const item of layers) {
      index.set(item.id, { item, blocked, parentId });
      if (item.type === "group")
        visit(item.children, blocked || item.locked || isHidden(item), item.id);
    }
  }
  visit(items, false);
  return index;
}

export function cloneLayer(item: CanvasLayer): CanvasLayer {
  const copy = { ...item, id: crypto.randomUUID() };
  return copy.type === "group" ? { ...copy, children: copy.children.map(cloneLayer) } : copy;
}

export function createGroup(ids: ReadonlySet<string>, layers: CanvasLayer[], name?: string) {
  const selected = layers.filter((item) => ids.has(item.id));
  if (selected.length < 2) return;
  const origin = (axis: "x" | "y") => {
    const positions = selected.map((item) => item[axis]);
    return Math.max(Math.min(...positions), Math.max(...positions) - 4);
  };
  const x = origin("x");
  const y = origin("y");
  const children = selected.map((item) => ({ ...item, x: item.x - x, y: item.y - y }));
  return canvasLayerSchema.safeParse({
    type: "group",
    id: crypto.randomUUID(),
    name,
    x,
    y,
    width: 0.2,
    height: 0.2,
    children,
  }).data;
}

export function unwrapGroup(
  item: Extract<CanvasLayer, { type: "group" }>,
  size: CanvasDocument["size"],
) {
  return item.children.map((child) => ({
    ...child,
    ...composePose(item, child, size),
    opacity: child.opacity * item.opacity,
    hidden: isHidden(item) || child.hidden,
  }));
}

export const clampPosition = (value: number) => Math.max(-4, Math.min(4, value));

export function moveLayer(item: CanvasLayer, delta: Point): CanvasLayer {
  if (!delta.x && !delta.y) return item;
  return { ...item, x: clampPosition(item.x + delta.x), y: clampPosition(item.y + delta.y) };
}

export function reorderLayers(layers: CanvasLayer[], id: string, target: string) {
  if (id === target) return layers;
  const old = layers.findIndex((item) => item.id === id);
  const index = layers.findIndex((item) => item.id === target);
  if (old < 0 || index < 0 || containsLock(layers[old])) return layers;
  const ordered = [...layers];
  ordered.splice(old, 1);
  ordered.splice(index, 0, layers[old]);
  return ordered;
}
