# Jewelry Showcase Studio: Project Plan

> Planning document only. No implementation yet. Work is tracked as GitHub issues, grouped by milestone (one per phase) and an epic issue per phase.

## 1. Goal

Turn plain product photos of jewelry (1,000+ products, usually one phone photo each, mostly on white) into **4–6 professional showcase images per product** for Instagram (4:5). Each image follows a curated reference style (Pinterest and similar) and the brand's design system.

## 2. Key decisions

| Topic | Decision |
|---|---|
| Image providers | **OpenAI (the $100 credit)** and **Codex CLI** (`codex exec`, the codex-delegate approach). |
| Provider selection | Chosen **per batch**: a primary and a fallback provider. |
| Fallback trigger | Spend reaches the **budget cap** set for the provider, **or** the provider returns a quota/billing error. |
| Provenance | Every image records and shows whether it was made with **Credits** or **Codex**, plus model, estimated cost and attempts. |
| Vision tasks | Recipe extraction, category suggestion, product analysis and QC use a **selectable vision provider** (credits or Codex CLI). |
| OpenAI access type | **Unknown.** It may be API credit or ChatGPT/Codex usage. Spike M0 settles it; both providers sit behind one interface. |
| App stack | **Next.js (App Router) full-stack TypeScript** + a separate **Node worker** process. |
| Data | **PostgreSQL + MinIO in Docker** from day one (S3-compatible, so it moves to S3/R2 when hosted). |
| Queue | **pg-boss** (Postgres-backed), so there is no extra Redis service. |
| Deployment | **Local first, hostable later.** No auth until hosting. |
| UI language | **Bilingual Arabic / English with full RTL.** |
| Brands | **Multiple brands**: palette, mood & style rules, logo & fonts. |
| Product input | Bulk upload, usually one photo per product, mostly white background. **No clean-up step in MVP.** |
| Categories | **AI suggests, user confirms.** Eight fixed categories (below) with editable shot rules. |
| References | Uploaded images only. Each gets an AI-extracted, editable **style recipe**. |
| Variants | Configurable **per batch** (1–6, default 4). |
| Output format | **Instagram feed 4:5** only (more formats later). |
| Review | **Every image needs human approval** before export. |
| Text/logo overlays | **Later phase.** |

## 3. Generation approach: reference-guided re-staging

We do not cut out and paste the jewelry. Worn, held or hung jewelry composited onto hands, necks or ankles looks fake. Instead, for each (product, reference) pair the image model receives:

1. **The product photo** (the source of truth for the jewelry).
2. **The reference image** (pose, composition, lighting and mood only).
3. **An instruction** composed from the reference's style recipe, the brand palette and strict preservation rules, e.g.:

```
Replace the jewelry in image 2 with the exact piece shown in image 1. Keep its shape, stone count,
cut, setting, metal color and chain type exactly. Keep the pose, framing and lighting of image 2.
Recolor the background to <brand neutral> and the fabric to <brand primary>. Portrait 4:5.
Do not add text, logos or extra jewelry.
```

Fidelity safeguards:
- References are matched to products by category rules.
- An automated QC step compares the output against the product photo.
- One automatic regeneration on failure.
- Mandatory human review before export.

## 4. Architecture

```
            ┌──────────────────────── Next.js app (apps/web) ────────────────────────┐
            │  References · Brands · Categories · Products · Batches · Review · Spend │
            └──────────────┬──────────────────────────────────────────┬──────────────┘
                           │ server actions / route handlers          │ signed URLs
                           ▼                                          ▼
                    PostgreSQL (data + pg-boss queue)            MinIO (S3) images
                           ▲                                          ▲
                           │ jobs                                     │
            ┌──────────────┴──────────── Node worker (apps/worker) ───┴──────────────┐
            │ recipe extraction · category suggestion · product analysis ·           │
            │ variant planning · prompt composition · generation · QC · 4:5 crop     │
            └──────────────┬──────────────────────────────────────────┬──────────────┘
                           ▼                                          ▼
                 OpenAI provider (credits)                 Codex CLI provider (`codex exec`)
                           └──── provider registry + spend ledger + budget cap ────┘
```

### Monorepo layout (planned)

```
apps/web        Next.js App Router UI + API (TypeScript)
apps/worker     Node worker: pg-boss consumers, provider calls, image post-processing (sharp)
packages/core   Domain types, zod schemas (recipes, QC results), prompt templates, planner
packages/db     Schema, migrations, data access
packages/providers  ImageProvider / VisionProvider interfaces + OpenAI and Codex CLI adapters
docker-compose.yml  Postgres + MinIO (+ bucket init)
```

### Core data model (planned)

- **Brand**: name, palette slots (primary, secondary, neutral, accent), mood words, do/don't rules, logo, fonts
- **Category**: slug, name_ar, name_en, shot rules (shot types, body placement, props)
- **Reference**: image, category tags, **StyleRecipe** (JSON, editable), extraction status
- **Product**: SKU, brand, image, suggested category + confidence, confirmed category, attributes (metal, stones, style, colors, description)
- **Batch**: brand, products, variants per product, primary/fallback image provider, vision provider, status
- **Variant**: product, reference, prompt snapshot, status, final image, QC result, review decision
- **Attempt**: variant, provider (`openai` | `codex`), model, estimated cost, duration, error, output
- **SpendLedger**: every paid call; per-provider budget caps
- **ReviewDecision**: approve / reject + reason / regenerate request

### Provider fallback rules

1. Before each call, check the primary provider's ledger against its budget cap. If over the cap, use the fallback.
2. Quota or billing errors from a provider switch the rest of the batch to the fallback and notify the user.
3. Transient errors are retried with exponential backoff, then the variant falls back.
4. Each provider has its own concurrency limit. Codex CLI will likely need low concurrency.

## 5. Categories and default shot rules (editable in app)

| Category (AR) | EN | Default shot types |
|---|---|---|
| خاتم | Ring | On finger (hand pose), held between fingers, on plinth / ring box, macro on surface |
| خلخال | Anklet | On ankle (sand, stone step, water edge), flat lay on fabric, draped on prop |
| انسيال | Chain bracelet | On wrist, draped over curved prop, flat lay |
| Hand Chain | Hand chain | Worn on back of hand (fingers spread), flat lay |
| اسوره | Bangle | On wrist (stacked), standing on plinth, on fabric |
| سلسله | Necklace / chain | On neck / collarbone, hung on prop or bust, held in hand, on draped fabric |
| سلسله احجار طبيعيه | Natural-stone necklace | On neck, natural props (raw stones, wood, botanicals), flat lay |
| Brooch | Brooch | On lapel / blazer / scarf, close-up on fabric, on plinth |

## 6. Phases (milestones)

| Milestone | Outcome |
|---|---|
| **M0 · Spikes & Validation** | Know what the $100 credit is, how Codex CLI generates images, and which provider gives acceptable fidelity. |
| **M1 · Foundations** | Monorepo, Docker (Postgres + MinIO), schema, storage, AR/EN RTL shell, queue + worker, provider interfaces + adapters, spend ledger. |
| **M2 · Brands & References** | Multi-brand design systems, category shot rules, reference library with editable style recipes. |
| **M3 · Products & Generation** | Bulk product upload, AI category suggestion + confirm, planner, prompts, batch setup, generation worker with fallback, QC, provenance, live progress. |
| **M4 · Review & Export** | Review grid, reject/regenerate, ZIP export, spend & usage dashboard. |
| **M5 · Later** | Text/logo overlays, auth, hosting, e-commerce integration, more output formats. |

## 7. Risks

| Risk | Mitigation |
|---|---|
| Using a ChatGPT/Codex subscription for bulk client work may conflict with OpenAI terms or hit usage limits | Spike M0 reviews the terms and limits before we build on it; the API key path is the preferred route if available |
| The model changes product details (stones, chain, setting) | Strict preservation prompt, category-matched references, QC, regeneration, mandatory review |
| Wrong scale on worn shots | Category placement rules; QC checks scale; reject reasons feed back into recipes |
| Only one product angle | The model sees one view; prefer references with a similar viewing angle (recipe stores camera angle) |
| $100 credit runs out mid-batch | Spend ledger + cap + automatic fallback to Codex, visible per image |
| Codex CLI is slow or rate-limited | Low per-provider concurrency, resumable jobs, progress page |
| Pricing changes | Model IDs and per-image cost estimates live in config |

## 8. Open questions

- What exactly does the $100 credit cover: an API key, or ChatGPT/Codex usage? (Spike #1)
- Exact OpenAI image model, sizes supported for 4:5, and cost per image. (Spike #1)
- Codex CLI image invocation, output handling, throughput and terms. (Spike #2)
- E-commerce platform for later integration.
