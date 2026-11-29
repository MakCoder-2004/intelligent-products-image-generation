import { isHidden, type CanvasLayer } from "./schema.ts";

export type Point = { x: number; y: number };
export type Bounds = Point & { width: number; height: number };
export type Axis = "x" | "y";
export type Alignment = "start" | "center" | "end";

export function unionBounds(items: readonly Bounds[]): Bounds {
  const x = Math.min(...items.map((item) => item.x));
  const y = Math.min(...items.map((item) => item.y));
  return {
    x,
    y,
    width: Math.max(...items.map((item) => item.x + item.width)) - x,
    height: Math.max(...items.map((item) => item.y + item.height)) - y,
  };
}

const length = (box: Bounds, axis: Axis) => (axis === "x" ? box.width : box.height);
const marks = (box: Bounds, axis: Axis) => [
  box[axis],
  box[axis] + length(box, axis) / 2,
  box[axis] + length(box, axis),
];

export function snapBounds(box: Bounds, targets: readonly Bounds[], tolerance: number) {
  function closest(axis: Axis) {
    let best: { delta: number; guide: number } | undefined;
    for (const target of targets) {
      for (const guide of marks(target, axis)) {
        for (const edge of marks(box, axis)) {
          const delta = guide - edge;
          if (Math.abs(delta) <= tolerance && (!best || Math.abs(delta) < Math.abs(best.delta)))
            best = { delta, guide };
        }
      }
    }
    return best;
  }
  return { x: closest("x"), y: closest("y") };
}

export function alignBounds(items: readonly Bounds[], axis: Axis, alignment: Alignment) {
  const outer = unionBounds(items);
  const index = { start: 0, center: 1, end: 2 }[alignment];
  return items.map((item) => marks(outer, axis)[index] - marks(item, axis)[index]);
}

export function distributeBounds(items: readonly Bounds[], axis: Axis) {
  if (items.length < 3) return items.map(() => 0);
  const order = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item[axis] - b.item[axis]);
  const first = order[0].item;
  const last = order[order.length - 1].item;
  const span = last[axis] + length(last, axis) - first[axis];
  const total = items.reduce((sum, item) => sum + length(item, axis), 0);
  const gap = (span - total) / (items.length - 1);
  const deltas = items.map(() => 0);
  let position = first[axis] + length(first, axis) + gap;
  for (const { item, index } of order.slice(1, -1)) {
    deltas[index] = position - item[axis];
    position += length(item, axis) + gap;
  }
  return deltas;
}

type Size = { width: number; height: number };
type Pose = Pick<CanvasLayer, "x" | "y" | "rotation" | "scale" | "flipX" | "flipY">;

function transform(point: Point, pose: Pose) {
  const angle = (pose.rotation * Math.PI) / 180;
  const x = point.x * pose.scale * (pose.flipX ? -1 : 1);
  const y = point.y * pose.scale * (pose.flipY ? -1 : 1);
  return {
    x: x * Math.cos(angle) - y * Math.sin(angle),
    y: x * Math.sin(angle) + y * Math.cos(angle),
  };
}

export function composePose(parent: Pose, child: Pose, size: Size): Pose {
  const offset = transform({ x: child.x * size.width, y: child.y * size.height }, parent);
  const rotation = parent.rotation + child.rotation * (parent.flipX === parent.flipY ? 1 : -1);
  return {
    x: parent.x + offset.x / size.width,
    y: parent.y + offset.y / size.height,
    scale: parent.scale * child.scale,
    rotation: rotation % 360,
    flipX: parent.flipX !== child.flipX,
    flipY: parent.flipY !== child.flipY,
  };
}

export function localDelta(delta: Point, pose: Pose, size: Size) {
  const angle = (-pose.rotation * Math.PI) / 180;
  const x = delta.x * Math.cos(angle) - delta.y * Math.sin(angle);
  const y = delta.x * Math.sin(angle) + delta.y * Math.cos(angle);
  return {
    x: (x * (pose.flipX ? -1 : 1)) / pose.scale / size.width,
    y: (y * (pose.flipY ? -1 : 1)) / pose.scale / size.height,
  };
}

export function layerLayout(layers: readonly CanvasLayer[], size: Size) {
  const entries = new Map<string, { box: Bounds; parent: Pose; parentId?: string }>();
  const origin: Pose = { x: 0, y: 0, scale: 1, rotation: 0, flipX: false, flipY: false };
  function visit(items: readonly CanvasLayer[], parent: Pose, parentId?: string): Bounds[] {
    return items.flatMap((item) => {
      if (isHidden(item)) return [];
      const pose = composePose(parent, item, size);
      const w = item.width * size.width;
      const h = item.height * size.height;
      const box = { ...pose, x: pose.x * size.width, y: pose.y * size.height };
      const children = item.type === "group" ? visit(item.children, pose, item.id) : [];
      const bounds = unionBounds(
        children.length
          ? children
          : [
              { x: 0, y: 0 },
              { x: w, y: 0 },
              { x: 0, y: h },
              { x: w, y: h },
            ].map((corner) => {
              const point = transform(corner, pose);
              return { x: box.x + point.x, y: box.y + point.y, width: 0, height: 0 };
            }),
      );
      entries.set(item.id, { box: bounds, parent, parentId });
      return [bounds];
    });
  }
  visit(layers, origin);
  return entries;
}

export function flipLayer(item: CanvasLayer, axis: Axis, size: Size, center?: Point): CanvasLayer {
  const pivot = center ?? { x: (item.width * size.width) / 2, y: (item.height * size.height) / 2 };
  const offset = transform(
    { x: axis === "x" ? pivot.x * 2 : 0, y: axis === "y" ? pivot.y * 2 : 0 },
    item,
  );
  return {
    ...item,
    x: item.x + offset.x / size.width,
    y: item.y + offset.y / size.height,
    flipX: axis === "x" ? !item.flipX : item.flipX,
    flipY: axis === "y" ? !item.flipY : item.flipY,
  };
}
