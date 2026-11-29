import { expect, it } from "vitest";
import {
  alignBounds,
  composePose,
  distributeBounds,
  localDelta,
  snapBounds,
  unionBounds,
} from "./layout.ts";

const bounds = [
  { x: 10, y: 4, width: 5, height: 15 },
  { x: 23, y: 24, width: 8, height: 10 },
  { x: 45, y: 55, width: 12, height: 5 },
];

it("snaps the nearest edges and centers independently within the tolerance", () => {
  expect(
    snapBounds(
      { x: 48, y: 95, width: 8, height: 8 },
      [{ x: 0, y: 0, width: 100, height: 100 }, bounds[2]],
      4,
    ),
  ).toEqual({
    x: { delta: -1, guide: 51 },
    y: { delta: 1, guide: 100 },
  });
  expect(snapBounds(bounds[0], [bounds[2]], 5)).toEqual({ x: undefined, y: undefined });
});

it("aligns selection edges and centers and spaces unequal layers by equal gaps", () => {
  expect(unionBounds(bounds)).toEqual({ x: 10, y: 4, width: 47, height: 56 });
  expect(alignBounds(bounds, "x", "start")).toEqual([0, -13, -35]);
  expect(alignBounds(bounds, "x", "center")).toEqual([21, 6.5, -17.5]);
  expect(alignBounds(bounds, "y", "end")).toEqual([41, 26, 0]);
  expect(distributeBounds(bounds, "x")).toEqual([0, 3, 0]);
  expect(distributeBounds(bounds, "y")).toEqual([0, 8, 0]);
});

it("preserves a child pose when a scaled, rotated and flipped group is dissolved", () => {
  const size = { width: 100, height: 200 };
  const parent = { x: 0.5, y: 0.3, rotation: 90, scale: 2, flipX: true, flipY: false };
  const child = { x: 0.1, y: 0.05, rotation: 30, scale: 1.5, flipX: false, flipY: true };
  const merged = composePose(parent, child, size);
  expect(merged).toMatchObject({ scale: 3, rotation: 60, flipX: true, flipY: true });
  expect(merged.x).toBeCloseTo(0.3);
  expect(merged.y).toBeCloseTo(0.2);
  const delta = localDelta({ x: -20, y: -20 }, parent, size);
  expect(delta.x).toBeCloseTo(child.x);
  expect(delta.y).toBeCloseTo(child.y);
});
