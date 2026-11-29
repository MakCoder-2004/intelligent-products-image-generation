import { expect, it } from "vitest";
import { isSafeStickerSvg, readSticker } from "./sticker-files";

const svg = (markup: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">${markup}</svg>`;
const valid = svg(
  '<defs><linearGradient id="gold"><stop stop-color="#ac8332"/></linearGradient></defs><path fill="url(#gold)" d="M0 0h24v24H0z"/>',
);

it("allows static paths and local gradient references and decodes the sticker through sharp", async () => {
  expect(isSafeStickerSvg(Buffer.from(valid))).toBe(true);
  const file = new File([valid], "gold.svg", { type: "image/svg+xml" });
  expect(await readSticker(file)).toMatchObject({
    width: 24,
    height: 24,
    contentType: "image/svg+xml",
  });
});

it.each([
  "<script/>",
  "<foreignObject/>",
  '<rect onload="open()"/>',
  '<image href="https://example.invalid/image.png"/>',
  '<use href="&#x2f;&#x2f;example.invalid/a#id"/>',
  '<rect style="fill:url(https://example.invalid/a.svg#id)"/>',
  '<rect style="fill:u\\72 l(/external.svg#id)"/>',
  "<style>@import '/image.css';</style>",
  "<style><![CDATA[.mark {fill: url(//example.invalid/a.svg#gold)}]]></style>",
  "<style>.mark {fill: exp/**/ression(invalid)}</style>",
  "<style>.mark {fill: javascript:invalid}</style>",
])("rejects unsafe SVG markup %s", (markup) => {
  expect(isSafeStickerSvg(Buffer.from(svg(markup)))).toBe(false);
});

it("accepts a stylesheet with local gradient references", async () => {
  const styled = svg(
    '<style>/* Brand colors */ .mark { fill: url("#gold"); }</style>' +
      '<defs><linearGradient id="gold"><stop stop-color="#ac8332"/></linearGradient></defs>' +
      '<rect class="mark" width="24" height="24"/>',
  );
  const file = new File([styled], "logo.svg", { type: "image/svg+xml" });
  expect(await readSticker(file)).toMatchObject({ width: 24, height: 24 });
});

it("rejects XML declarations that load external entities and malformed SVG", () => {
  expect(
    isSafeStickerSvg(Buffer.from('<!DOCTYPE svg SYSTEM "https://example.invalid/file">\n' + valid)),
  ).toBe(false);
  expect(isSafeStickerSvg(Buffer.from(valid.slice(0, -3)))).toBe(false);
});
