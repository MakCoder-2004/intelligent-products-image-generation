import { bundledFaces } from "@ipig/canvas/fonts";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const bundled = bundledFaces.find(({ filename }) => filename === file);
  if (!bundled) return new Response(null, { status: 404 });
  const webRequire = createRequire(resolve(process.cwd(), "package.json"));
  const canvasRequire = createRequire(webRequire.resolve("@ipig/canvas/fonts"));
  const bytes = await readFile(
    canvasRequire.resolve(`${bundled.package}/files/${bundled.filename}`),
  );
  return new Response(Uint8Array.from(bytes), {
    headers: {
      "Content-Type": "font/woff2",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=86400",
    },
  });
}
