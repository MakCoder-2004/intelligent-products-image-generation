# AGENTS.md

Instructions for any AI coding agent (Codex, Claude, Cursor, …) working in this repository. Read this file fully before writing code.

## 1. What this project is

A local-first web app that turns plain jewelry product photos into on-brand **Instagram 4:5 showcase images**. It then lets the user finish them in a **Canva-style canvas editor**.

- Products are re-staged in the style of uploaded **reference images**, recolored to the **brand design system**.
- Image generation and vision run through two interchangeable providers: **OpenAI (credits)** and **Codex CLI**. Each batch has a primary provider and an automatic fallback. Every image records which provider made it.
- Every image is reviewed by a human before export.

The project is in the **planning stage**. The source of truth is:

| Read | For |
|---|---|
| [docs/PLAN.md](docs/PLAN.md) | Decisions, architecture, data model, categories, canvas design, risks |
| [docs/TESTING.md](docs/TESTING.md) | How to verify your work (**mandatory**) |
| [docs/DESIGN.md](docs/DESIGN.md) | The Soft Studio design system and the screen each UI ticket must match (**mandatory for UI work**) |
| The GitHub issue you are working on | Scope, acceptance criteria, dependencies |
| `docs/decisions/` | Decision records produced by spikes (created as spikes finish) |

## 2. Where to start

Work goes **milestone by milestone, in dependency order**. Every ticket lists `Depends on`. **Never start a ticket whose dependencies are still open.**

| Order | Milestone | Epic | Notes |
|---|---|---|---|
| 1 | M0 · Spikes & Validation | #1 | #7 and #8 need the human (account access, OpenAI terms). Produce decision records; do not build app features here. |
| 2 | M1 · Foundations | #2 | Start with #11 (monorepo), then #12 → #13 → #14 / #15 → #16 → #17 → #18 / #19 → #20. |
| 3 | M2 · Brands & References | #3 | |
| 4 | M3 · Products & Generation | #4 | |
| 5 | M4 · Review & Export | #5 | MVP ends here. |
| 6 | M5 · Canvas Editor | #48 | Starts with #49 (document schema + shared renderer). |
| 7 | M6 · Later | #6 | Auth, hosting, integrations. |

To find the next ticket:

```
gh issue list --milestone "M1 · Foundations" --state open
gh issue view <number>
```

## 3. Workflow for every ticket

1. Read the ticket, its epic, and the parts of `docs/PLAN.md` it touches.
2. Create a branch: `feat/<issue-number>-<short-slug>` (or `spike/…`, `chore/…`).
3. Implement **only the ticket's scope**. If you discover extra work, open or propose a new issue instead of expanding the PR.
4. **Verify** the work following [docs/TESTING.md](docs/TESTING.md): browser verification for anything user-facing, plus the few automated tests the ticket deserves.
5. Open a PR with `Closes #<number>`. Fill in the PR template, including the **acceptance criteria → evidence** table.
6. If you changed a decision in the plan, update `docs/PLAN.md` or add a decision record in `docs/decisions/NNNN-title.md`, and say so in the PR.

## 4. Architecture rules (non-negotiable)

**Stack**
- Next.js App Router + TypeScript (`apps/web`)
- Node worker (`apps/worker`) with **pg-boss** on Postgres
- **Postgres + MinIO** via Docker Compose
- **Konva** for the canvas

**Layout**

```
apps/web            UI + route handlers / server actions
apps/worker         job consumers, provider calls, image processing (sharp), server-side canvas render
packages/core       domain types, zod schemas, prompt templates, variant planner, fallback router
packages/db         schema, migrations, data access
packages/providers  ImageProvider / VisionProvider interfaces + openai, codex, fake adapters
packages/canvas     canvas document schema + shared renderer (browser + Node)
```

**Providers and money**
- App and worker code **never** call OpenAI or Codex directly. Use the `packages/providers` interfaces only.
- **Every** provider call goes through the spend ledger and budget-cap check (#20). No exceptions, including vision calls and canvas AI edits.
- Development and tests use the **fake provider** by default (`PROVIDER_MODE=fake`). Real providers cost real money. **Never** run them in loops, tests or CI without explicit approval from the human.
- Errors from providers must be mapped to the typed errors (`QuotaExceeded`, `BillingError`, `RateLimited`, `Transient`, `InvalidOutput`). The fallback logic depends on them.

**Data and jobs**
- Validate every boundary with **zod**: API input, provider output, canvas documents, recipes.
- Store images in **object storage**, never in the database. The DB stores keys and metadata.
- Jobs must be **idempotent and resumable**. A worker restart mid-batch must not duplicate spend or lose progress.
- Record provenance on every generated image: provider, model, estimated cost, attempts, QC result.

**UI**
- Every screen matches its board in the prototype pixel-for-pixel ([docs/DESIGN.md](docs/DESIGN.md), sources in `docs/design/screens/`). Use the tokens in `docs/design/tokens.json`; no raw hex, px or font values that are not tokens.
- Every UI string goes through i18n with both **`ar` and `en`** messages. No hard-coded text.
- RTL-safe styling only: logical CSS properties (`ms-*`, `me-*`, `start`, `end`), never `left` / `right` for layout.
- Category names are shown with their Arabic name: خاتم · خلخال · انسيال · Hand Chain · اسوره · سلسله · سلسله احجار طبيعيه · Brooch.

**Generation rules**
- Prompts must always include the **product preservation clause**: never change stones, shape, setting, chain type or metal color.
- The image model must **never render text or logos**. Text and logos are canvas layers.
- The generated original is never overwritten. Canvas edits are versions on top.

## 5. Coding conventions

- TypeScript `strict`; no `any` without a comment explaining why.
- Small modules with pure functions for logic (planner, router, prompt composer). Pure logic is what the automated tests target.
- Server-only code stays out of client components. Secrets come only from env (`.env` is never committed; keep `.env.example` current).
- Add a dependency only when it clearly saves work, and say why in the PR.
- No dead code, commented-out code or TODOs without an issue number.

## 6. Definition of done

A ticket is done only when **all** of these are true:

- [ ] Every acceptance criterion in the issue is met **and has evidence** in the PR (see TESTING.md).
- [ ] User-facing screens match their prototype board (side-by-side screenshot in the PR).
- [ ] User-facing changes were verified in a real browser in **both Arabic (RTL) and English**, with no console errors.
- [ ] Automated tests were added **only where TESTING.md says they belong**, and they pass.
- [ ] `pnpm verify` passes (lint, typecheck, tests).
- [ ] No real provider was called without the human's approval; spend went through the ledger.
- [ ] Docs and decision records are updated if anything in the plan changed.

## 7. When to stop and ask the human

- Anything that **spends money** on real providers, or needs account access (OpenAI, ChatGPT, Codex login).
- Legal / terms questions (e.g. using Codex CLI for bulk client work).
- An acceptance criterion is ambiguous, or conflicts with `docs/PLAN.md`.
- A decision would change the stack, the data model, or the provider strategy.
