import Konva from "konva";
import { maxCanvasDimension } from "./schema.ts";

type InkBounds = { left: number; top: number; right: number; bottom: number };
type Paint = (context: CanvasRenderingContext2D, mode: "fill" | "stroke") => void;
type Gradient = (context: CanvasRenderingContext2D) => CanvasGradient;

export function bendText(
  bounds: InkBounds,
  center: number,
  radius: number,
  bend: number,
  paint: Paint,
  gradient: Gradient | undefined,
  outline: boolean,
) {
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  const displacement = (x: number) => bend * radius * (1 - Math.cos((x - center) / radius));
  const shifts = [0, displacement(bounds.left), displacement(bounds.right)];
  const minShift = Math.floor(Math.min(...shifts));
  const maxShift = Math.ceil(Math.max(...shifts));
  const curvedHeight = height + maxShift - minShift;
  const resolution = Math.min(1, maxCanvasDimension / Math.max(width, curvedHeight));
  const source = Konva.Util.createCanvasElement();
  source.width = Math.ceil(width * resolution);
  source.height = Math.ceil(height * resolution);
  const sourceContext = source.getContext("2d")!;
  const curved = Konva.Util.createCanvasElement();
  curved.width = source.width;
  curved.height = Math.ceil(curvedHeight * resolution);
  const target = curved.getContext("2d")!;

  function warp() {
    // Adjacent strips share their displaced edges. The source contains the fully
    // shaped line, so ligatures and cursive joins bend with the rest of the ink.
    for (let x = 0; x < source.width; x += 4) {
      const span = Math.min(4, source.width - x);
      const start = displacement(bounds.left + x / resolution);
      const end = displacement(bounds.left + (x + span) / resolution);
      target.setTransform(
        1,
        ((end - start) * resolution) / span,
        0,
        1,
        x,
        (start - minShift) * resolution,
      );
      target.drawImage(source, x, 0, span, source.height, 0, 0, span, source.height);
    }
    target.resetTransform();
  }

  sourceContext.setTransform(
    resolution,
    0,
    0,
    resolution,
    -bounds.left * resolution,
    -bounds.top * resolution,
  );
  if (outline && !gradient) paint(sourceContext, "stroke");
  paint(sourceContext, "fill");
  warp();
  if (gradient) {
    target.save();
    target.scale(resolution, resolution);
    target.translate(-bounds.left, -bounds.top - minShift);
    target.globalCompositeOperation = "source-in";
    target.fillStyle = gradient(target);
    target.fillRect(
      bounds.left,
      bounds.top + minShift,
      curved.width / resolution,
      curved.height / resolution,
    );
    target.restore();
    if (outline) {
      sourceContext.clearRect(
        bounds.left,
        bounds.top,
        source.width / resolution,
        source.height / resolution,
      );
      paint(sourceContext, "stroke");
      target.globalCompositeOperation = "destination-over";
      warp();
    }
  }
  return {
    image: curved,
    x: bounds.left,
    y: bounds.top + minShift,
    width: curved.width / resolution,
    height: curved.height / resolution,
  };
}
