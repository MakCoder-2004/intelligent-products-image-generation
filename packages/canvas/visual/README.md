# Canvas visual parity

Keep the web dev server running at `http://127.0.0.1:3100` or set `BASELINE_URL` to its origin. Use an installed Playwright Chromium browser.
Run `corepack pnpm test:visual:baselines` to capture the browser PNGs into `baselines/`.
Run `corepack pnpm test:visual` to compare the Node renderer against those PNGs.

The `canvas-content` sample uses Tajawal through the uploaded-font alias and includes
Arabic letter spacing, mixed-direction text with paired punctuation, a curved Arabic heading,
layer-anchored gradients, locked and hidden layers, and a filled frame with a vector placeholder.
Install the canvas package
dependencies before capturing the sample. The Node renderer unpacks WOFF/WOFF2
font outlines to SFNT and registers them directly through Konva's Skia-based backend.

The image-tool samples cover each adjustment on its own, crop with rotation and both flips,
all bundled effects in each blend mode, and Arabic heading and logo placement in square and
Story formats. Capture their PNGs through the same browser baseline command.

The full-resolution template fixture runs in the Canvas golden path. It captures
the filled Arabic/English layout at 1080 × 1350 from the browser and compares it
with the shared Node flatten function. It captures the browser image during the
test, so the fixture needs no checked-in PNG baseline.
