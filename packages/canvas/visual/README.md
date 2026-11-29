# Canvas visual parity

Keep the web dev server running at `http://127.0.0.1:3100` or set `BASELINE_URL` to its origin. Use an installed Playwright Chromium browser.
Run `corepack pnpm test:visual:baselines` to capture the browser PNGs into `baselines/`.
Run `corepack pnpm test:visual` to compare the Node renderer against those PNGs.
