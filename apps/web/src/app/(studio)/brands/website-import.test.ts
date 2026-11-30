import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { isPublicAddress, publicWebsiteUrl } from "./public-website";
import { inspectWebsite } from "./website-import";

describe("website import boundary", () => {
  it("normalizes public storefront domains and rejects local destinations and invalid schemes", () => {
    expect(publicWebsiteUrl("shop.studio-design.com/store#theme").href).toBe(
      "https://shop.studio-design.com/store",
    );
    for (const url of [
      "localhost",
      "https://example.internal",
      "http://127.0.0.1/",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "https://shop.studio-design.com:8080/",
      "https://name:secret@shop.studio-design.com",
      "file:///etc/hosts",
    ])
      expect(() => publicWebsiteUrl(url)).toThrow();
    for (const address of [
      "127.0.0.1",
      "10.0.0.1",
      "169.254.0.1",
      "100.64.0.1",
      "::ffff:192.168.0.1",
      "fc00::1",
      "::1",
      "2001:db8::1",
    ]) {
      expect(isPublicAddress(address)).toBe(false);
    }
    expect(isPublicAddress("1.1.1.1")).toBe(true);
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);
  });

  it("imports brand metadata, stylesheet colors and an ordinary logo while ignoring unsafe resources", async () => {
    const home = new URL("https://shop.studio-design.com/");
    const image = await sharp({
      create: { width: 48, height: 24, channels: 4, background: "#2E5E4E" },
    })
      .png()
      .toBuffer();
    const site = `<!doctype html>
      <title>Shop · Storefront</title>
      <meta name="description" content="Minimal, handcrafted rings.">
      <script type="application/ld+json">{"@graph":[{"@type":"Product","name":"Ring"},{"@type":"JewelryStore","name":"Aster Studio","logo":"http://127.0.0.1/logo.png"}]}</script>
      <link rel="stylesheet" href="/theme.css">
      <header class="site-branding"><img src="/assets/logo.png" alt="Aster Studio logo"></header>
      <h1>Handcrafted <em>jewelry</em></h1>`;
    const css = `
      :root { --brand-primary: #2e5e4e; --brand-secondary: rgb(217 196 166); --background: #f2eee8; --accent: hsl(15, 55%, 52%); }
      body { background: var(--background); font-family: "DM Sans", sans-serif; }
      h1 { font-family: "Cormorant Garamond", serif; }
    `;
    const result = await inspectWebsite(home, async (url, purpose) => {
      if (purpose === "page" && url.href === home.href)
        return { url, bytes: Buffer.from(site), mime: "text/html" };
      if (purpose === "style" && url.pathname === "/theme.css")
        return { url, bytes: Buffer.from(css), mime: "text/css" };
      if (purpose === "logo" && url.pathname === "/assets/logo.png")
        return { url, bytes: image, mime: "image/png" };
      throw new Error("Unexpected resource");
    });
    expect(result).toMatchObject({
      name: "Aster Studio",
      source: "shop.studio-design.com",
      palette: {
        primary: "#2E5E4E",
        secondary: "#D9C4A6",
        neutral: "#F2EEE8",
        accent: expect.stringMatching(/^#[0-9A-F]{6}$/),
      },
      fonts: ["DM Sans", "Cormorant Garamond"],
      mood: ["minimal", "handcrafted"],
    });
    const png = Buffer.from(result?.logo ?? "", "base64");
    expect(await sharp(png).metadata()).toMatchObject({ width: 48, height: 24, format: "png" });
  });

  it("keeps a styled header logo ahead of unrelated promotional images", async () => {
    const home = new URL("https://shop.studio-design.com/");
    const page = `<title>Aster Studio</title><header>
      <svg class="site-logo" width="48" height="24" viewBox="0 0 48 24">
        <style>.ink { fill: #2e5e4e }</style>
        <rect class="ink" width="48" height="24"/>
      </svg></header><main><img src="/sale-logo.png"></main>`;
    const result = await inspectWebsite(home, async (url, purpose) => {
      if (purpose === "page") return { url, bytes: Buffer.from(page), mime: "text/html" };
      throw new Error("The logo should come from the header");
    });
    const bytes = Buffer.from(result?.logo ?? "", "base64");
    const { dominant } = await sharp(bytes).stats();
    expect(dominant).toMatchObject({ g: expect.any(Number) });
    expect(dominant.g).toBeGreaterThan(dominant.r);
  });

  it("reads stated brand guidance and derives a mood from the palette alone", async () => {
    const home = new URL("https://shop.studio-design.com/");
    const withGuidelines = `
      <title>Aster Studio</title>
      <meta name="brand:mood" content="Art Deco, Understated">
      <section id="brand-guidelines">
        <h3>Do</h3><ul><li>Use matte cream plinths.</li></ul>
        <h3>Don’t</h3><ul><li>Use mirror props.</li></ul>
      </section>
      <section id="returns"><h3>Do</h3><ul><li>Keep the receipt.</li></ul></section>`;
    const scan = (html: string) =>
      inspectWebsite(home, async (url) => ({
        url,
        bytes: Buffer.from(html),
        mime: "text/html",
      }));
    expect((await scan(withGuidelines))?.declared).toEqual({
      mood: ["Art Deco", "Understated"],
      doRules: ["Use matte cream plinths."],
      dontRules: ["Use mirror props."],
    });
    const visualOnly = `<title>Aster Studio</title><style>
      :root { --brand-primary: #171717; --brand-secondary: #777; --background: #111; }
      </style>`;
    expect((await scan(visualOnly))?.mood).toEqual(["monochrome", "dramatic"]);
  });
});
