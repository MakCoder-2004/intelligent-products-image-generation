# Testing standards

> Scope of this document: **standards only.** The test tooling and scripts listed here are built as part of the foundation tickets (#11, #17, #49) and the tickets that need them. Nothing here exists yet.

## The principle

**A feature is verified when an agent has used it in a real browser and proven every acceptance criterion with evidence, not when a script turns green.**

Automated tests are kept **few and valuable**. They guard logic that is easy to break silently and expensive to get wrong: money, fallback, planning, prompts, data contracts, rendering parity. We do **not** write tests to raise coverage numbers.

```
Every ticket ──► 1. Browser verification by the agent (mandatory for anything a user can see)
            └──► 2. Automated tests ONLY if the ticket touches a "high-value" area (list below)
            └──► 3. Evidence in the PR: acceptance criterion → how it was proven
```

## 1. Browser verification (mandatory for user-facing work)

The implementing agent opens the running app in a browser and **uses the feature like the user would**. Use whatever browser tool you have: Playwright MCP, Claude's built-in browser or Claude in Chrome, Codex browser tooling, or `pnpm verify:ui` (Playwright, headed) if you have no interactive browser.

### Setup

```
docker compose up -d          # Postgres + MinIO
pnpm seed:demo                # demo brand, 8 categories, sample references and products
PROVIDER_MODE=fake pnpm dev   # web + worker with the fake provider (no cost)
```

### Steps

1. **Walk every acceptance criterion** of the issue in the UI, one by one.
2. **Compare against the design**: put the screen next to its board from [DESIGN.md](DESIGN.md) at the same width (1440) and check layout, spacing, sizes, colors, type and every state the board shows. Differences are bugs unless the PR explains them.
3. **Check both languages**: switch to **Arabic** and confirm:
   - the layout mirrors correctly (RTL)
   - text isn't clipped or reversed
   - icons and arrows point the right way
   Then check **English**.
4. **Check unhappy paths** relevant to the ticket:
   - empty states
   - invalid input
   - a provider failure (use fake-provider scenarios, below)
   - a worker restart mid-job, if the ticket involves jobs
5. **Watch the console and network**: no errors, no failed requests, no warnings introduced by your change.
6. **Check persistence**: reload the page and confirm the state survived.
7. **Capture evidence**:
   - screenshots (AR + EN) of the key states, next to the matching prototype board
   - a short screen recording or GIF for multi-step flows
   - notes on anything you could not verify

### Fake provider scenarios

The fake provider (built in #17) is deterministic and free. It is configured by env so agents can reproduce failures in the browser:

| `FAKE_PROVIDER_SCENARIO` | Behavior |
|---|---|
| `ok` (default) | Returns a sample 4:5 image / valid JSON after a short delay |
| `quota_after:N` | Succeeds N times, then raises `QuotaExceeded` (tests automatic fallback) |
| `rate_limited` | Raises `RateLimited` a few times, then succeeds (tests backoff) |
| `invalid_json` | Vision returns malformed output (tests `InvalidOutput` handling) |
| `slow:SECONDS` | Delays every call (tests progress UI, cancel, timeouts) |
| `qc_fail_rate:P` | QC fails with probability P (tests regeneration and review flags) |

Each fake provider can impersonate **OpenAI** or **Codex**, so badges, ledger and fallback look real in the UI.

### Real providers

Only with the human's explicit approval, and only for the case at hand (one image, not a batch). Never in loops, never in CI. Record the cost in the PR.

## 2. Automated tests: only where they earn their place

### Write automated tests for these areas

| Area | What to test | Type |
|---|---|---|
| **Fallback router & budget cap** (#20, #34) | Cap reached → switch; `QuotaExceeded` / `BillingError` → switch for the rest of the batch; `Transient` → retry with backoff then fallback; never exceeds cap; switch events recorded | Unit (pure logic) |
| **Provider error mapping** (#18, #19) | Real error payloads (recorded fixtures) map to the right typed error | Unit with fixtures |
| **Provider contract** (#17) | Every adapter (openai, codex, fake) passes the same contract suite against recorded fixtures | Contract |
| **Spend ledger** (#20) | Totals, per-provider caps, warning thresholds, no double-charging on job retry | Unit + DB integration |
| **Job resumability** (#16, #34) | Kill worker mid-batch → restart → no duplicate attempts or spend, batch completes | Integration (Postgres) |
| **Variant planner** (#31) | Category rules respected; diversity of shot types; no duplicate reference per product; deterministic; warns on too few references | Unit (table-driven) |
| **Prompt composer** (#32) | Preservation clause always present; brand palette substituted into recolorable slots; no text/logo requests; 4:5 specified | Unit |
| **Zod schemas** (recipes, QC, category suggestion, canvas documents) | Accept valid real-world samples; reject malformed provider output | Unit |
| **Canvas render parity** (#49, #57, #58, #63) | Same document rendered in browser and Node matches within tolerance, incl. Arabic text and filters | Visual regression |
| **Golden-path E2E** (max 5, see below) | Full user journeys with the fake provider | Playwright |

### Golden-path E2E suite (hard limit: 5 specs)

1. **References:** upload references → recipe extracted → edit recipe → saved.
2. **Products:** bulk upload → AI category suggested → bulk confirm.
3. **Generation with fallback:** start batch (OpenAI primary, Codex fallback, `quota_after:3`) → batch completes → badges show both providers → ledger matches.
4. **Review & export:** approve / reject / regenerate with keyboard → export ZIP contains only approved images with correct names and metadata.
5. **Canvas:** open image → add Arabic text with brand font + light adjustment → save version → export matches editor preview → apply template to a batch.

New E2E specs replace or extend these. They are not added per feature.

### Do NOT write

- Tests that a component renders, or markup/DOM snapshots.
- Tests that only assert a mock was called.
- Tests of getters, trivial mappers, constants, or library/framework behavior.
- Tests that call real providers (except the opt-in live smoke below).
- Duplicates of something the browser verification or a golden path already proves.

If you are unsure, ask: **"Would this test catch a bug that costs money, breaks a batch, corrupts data, or ships a wrong image?"** If not, don't write it.

## 3. Quality of AI output is evaluated, not unit-tested

Whether images keep the jewelry accurate can't be asserted by unit tests. It is measured with:

- **Eval set:** ~10 products across the 8 categories + ~5 references, stored in `fixtures/eval/` (from spike #9).
- **`pnpm eval:quality`** (opt-in, costs money, human approval): runs the eval set through the selected provider and produces a scorecard: fidelity, realism, placement, brand colors, first-pass rate, cost.
- Run it when prompts, planner or provider models change, and attach the scorecard to the PR.

## 4. Planned scripts (kept to the useful ones)

| Script | Purpose | Built in |
|---|---|---|
| `pnpm dev` | Web + worker | #11 |
| `pnpm seed:demo` | Demo brand, categories, sample references and products for browser verification | #11 / #24 |
| `pnpm verify` | Lint + typecheck + unit/contract/integration tests | #11 |
| `pnpm test:e2e` | The ≤ 5 golden-path Playwright specs (fake provider) | #11, specs added by their tickets |
| `pnpm verify:ui` | Headed Playwright helper that opens the app with seed data and captures AR/EN screenshots, for agents without a browser tool | #11 |
| `pnpm test:visual` | Canvas render parity (browser vs Node) | #49 |
| `pnpm test:live` | One real call per provider (opt-in, human approval, never CI) | #18 / #19 |
| `pnpm eval:quality` | AI output scorecard on the eval set (opt-in, costs money) | #9 / #35 |

CI runs `pnpm verify` and `pnpm test:e2e` (fake provider only).

## 5. Evidence in the PR

Every PR fills in this table (it is part of the PR template):

| Acceptance criterion | How it was verified | Evidence |
|---|---|---|
| e.g. "Simulated quota error mid-batch switches remaining variants to Codex" | Browser, `FAKE_PROVIDER_SCENARIO=quota_after:3`, batch of 2×4 | Screenshot of progress page with switch event + Codex badges (AR, EN); router unit test `fallback.test.ts` |

Plus:
- [ ] Verified in Arabic (RTL) and English
- [ ] No console errors / failed requests
- [ ] Reload / restart persistence checked (if relevant)
- [ ] Real provider calls: none, or approved and cost noted
