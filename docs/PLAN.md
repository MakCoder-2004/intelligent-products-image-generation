# Jewelry Showcase Studio: Project Plan

> Planning document only. No implementation yet. Work is tracked as GitHub issues, grouped by milestone (one per phase) and an epic issue per phase.

## 1. Goal

Turn plain product photos of jewelry (1,000+ products, usually one phone photo each, mostly on white) into **4–6 professional showcase images per product** for Instagram (4:5). Each image follows a curated reference style (Pinterest and similar) and the brand's design system.

## 2. Key decisions

| Topic | Decision |
|---|---|
| Image providers | Planned interchangeable **OpenAI API (Credits)** and **Codex CLI** (`codex exec`) adapters. [ADR 0001](decisions/0001-openai-access.md) approves fixture-based API adapter development; [ADR 0002](decisions/0002-codex-cli-provider.md) records the accepted Windows spike and **NO-GO for unattended deployment / automatic Codex fallback**. |
| Provider selection | Settings stores the studio’s default provider and each provider’s text/vision and image model. New uploads and batch setup preselect the provider. Batch-level primary, fallback and vision choices remain subject to the accepted live-use gates. Codex CLI uses its built-in image model. |
| Fallback trigger | Spend reaches the **budget cap** set for the provider, **or** the provider returns a quota/billing error. |
| Provenance | Every image records and shows whether it was made with **Credits** or **Codex**, plus model, estimated cost and attempts. |
| Vision tasks | Recipe extraction, category suggestion, product analysis and QC use a **selectable vision provider** (credits or Codex CLI). |
| OpenAI access type | **Separately funded API-key usage**, settled by owner-accepted [ADR 0001](decisions/0001-openai-access.md) (#7). **$100 is an illustrative budget**, not an existing subscription benefit or verified balance. Actual funds, model access and effective limits remain unknown; live use requires funded authorized access and separately approved spend. |
| App stack | **Next.js (App Router) full-stack TypeScript** + a separate **Node worker** process. |
| Data | **PostgreSQL + MinIO in Docker** from day one (S3-compatible, so it moves to S3/R2 when hosted). |
| Queue | **pg-boss** (Postgres-backed), so there is no extra Redis service. |
| Deployment | Local first. A [private single-owner server](SERVER.md) uses SSH-only access and [explicitly selected unattended Codex batches](decisions/0005-private-server.md). Public hosting still requires authentication. |
| UI language | **Bilingual Arabic / English with full RTL.** |
| Brands | **Multiple brands**: palette, mood & style rules, logo & fonts. New brands can start with a reviewable draft from public website markup and styles. The draft uses publicly stated brand guidance when available and suggests editable mood and rules from the site’s copy and visual palette otherwise. The typeface names inform canvas typography rules. A detected logo is saved when the brand is created. |
| Product input | Bulk upload, usually one photo per product, mostly white background. **No clean-up step in MVP.** |
| Categories | **AI suggests, user confirms.** Eight presets with editable shot rules. Users can approve new suggestions or create categories manually. |
| References | Uploaded images only, with **no fixed reference-count limit** on the library. Each gets an AI-extracted, editable **style recipe**. Library size is independent of variants per batch. |
| Variants | Configurable **per batch** (1–6, default 4). |
| Output format | **Instagram feed 4:5** only (more formats later). |
| Review | **Every image needs human approval** before export. |
| Canvas editor | **Canva-style editor** for any generated image (its own milestone after Review): text & fonts, image adjustments and light sliders, light-effect overlays, shapes/logo/stickers, AI edits & relighting, free resize, brand templates applied to whole batches. Replaces the old "text/logo overlays" idea. |

## 3. Generation approach: reference-guided re-staging

We do not cut out and paste the jewelry. Worn, held or hung jewelry composited onto hands, necks or ankles looks fake. Instead, for each (product, reference) pair the image model receives:

1. **The product photo** (the source of truth for the jewelry).
2. **The reference image** (pose, composition, lighting and mood only).
3. **An instruction** composed from the reference's style recipe, the brand palette and strict preservation rules, e.g.:

```
Replace the jewelry in image 2 with the exact piece shown in image 1. Keep its shape, stone count,
cut, setting, metal color and chain type exactly. Keep the pose, framing and lighting of image 2.
Apply the selected brand palette only to eligible existing scene surfaces (e.g. background or fabric).
Do not recolor the product. Portrait 4:5.
Do not add text, logos or extra jewelry.
```

Fidelity safeguards:
- References are matched to products by confirmed category, category shot rules and product compatibility first. For the requested variants, select distinct matching references with the most variety among suitable choices (e.g. shot types). Warn when suitable matches are limited; do not fill the requested count with incompatible or repeated references.
- Batch preview and submission spread each product's six best compatible references across the selection. Reuse remains possible when products share a limited shortlist.
- An automated QC step compares the output against the product photo. The progress page labels scene-only mismatches and uncertain results separately from fidelity failures.
- Multi-variant batches alternate between restrained palette treatments and natural reference colors. Each variant can recolor one eligible scene surface, with its own assignment checked by QC.
- One automatic regeneration for a visible QC mismatch. The retry keeps the original staging and adds guidance for the checks that failed. Uncertain details go to human review.
- Mandatory human review before export.

### General input-adaptation contract

The system adapts to the uploaded product image, selected brand identity and available references; supplied examples are evaluation inputs, not fixed runtime rules. The eight standard categories are presets. A clean studio can build its catalog from approved product suggestions or categories added manually.

- **Identify the subject from evidence:** use focus, framing and visible component continuity to infer the likely target jewelry or coherent assembly; distinguish incidental jewelry and props. Clear cases proceed on documented inference without requiring a manual target label. Genuinely ambiguous or multiple competing targets require confirmation; do not invent hidden details or stone counts. Target identification and category support are separate: if a clear jewelry type does not fit a category already in the catalog, suggest bilingual names and shot rules. The user can review and create it or choose an existing category. Non-jewelry or unclear classifications may be left unassigned. Generation requires a confirmed category.
- **Adapt staging and brand:** extract reusable pose, composition, lighting, camera, scene and eligible recolor surfaces into the reference recipe; choose distinct diverse suitable references under the compatibility rules above. Apply the selected brand's palette only to recipe-eligible existing non-product surfaces; brand mood/style also guides compatible reference choice, framing and lighting. Do not invent fabric/props to fill a palette slot or recolor skin or the product; retain material appearance where specified by the recipe/brand. Preserve product geometry, stones, setting, chain type and metal/stone colors; generated images contain no text or logos.
- **Record decisions:** retain product-specific observations, supporting evidence and uncertainties in existing product analysis; staging and surface eligibility in the recipe; why-reference in the plan; the actual product/reference/brand application in the prompt snapshot; and provider/model/cost/attempt/QC provenance in existing records. This specifies behavior through the planned records, not a new persisted schema. Uncertain observations remain uncertain instead of becoming asserted product facts.
- **Verify generality:** existing schema, planner and prompt tests plus fake-provider flows must use contrasting fixtures that independently swap products, selected brands and references and assert the expected dependent decisions while preservation and confirmation gates hold. For example, changing only the brand changes eligible scene instructions while retaining source product facts; irrelevant input changes need not alter a reference choice. No runtime dependence on sample filenames, sample categories beyond those available to the studio, fixed palettes/sites or hand-assigned sample matches. Fake fixtures verify orchestration and contracts; real visual interpretation and output fidelity still require M0 evaluation under separate live-call approval. Human ground truth for a bake-off is an evaluation aid, not a requirement to manually annotate every routine upload. Mandatory image review before export and the provider/live-use gates remain unchanged.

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

The diagram and layouts describe the intended architecture, subject to the accepted gates in §2. Development uses the fake provider; neither ADR authorizes further live calls, including #9/#10.

### Monorepo layout (planned)

```
apps/web        Next.js App Router UI + API (TypeScript)
apps/worker     Node worker: pg-boss consumers, provider calls, image post-processing (sharp)
packages/core   Domain types, zod schemas (recipes, QC results), prompt templates, planner
packages/db     Schema, migrations, data access
packages/providers  ImageProvider / VisionProvider interfaces + OpenAI and Codex CLI adapters
packages/canvas     Canvas document schema + shared Konva renderer (browser editor and server export)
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
- **SpendLedger**: every paid call and per-provider budget caps.
- **StudioPreferences** and **ProviderSettings**: studio-wide primary provider and per-provider models, with existing concurrency and budget settings retained.
- **ReviewDecision**: approve / reject + reason / regenerate request
- **CanvasDesign**: variant, canvas size, current version; **DesignVersion**: versioned document JSON (base image ref, layers, adjustments, effects), author, created_at
- **DesignTemplate**: brand, name, document JSON with placeholders and safe areas
- **FontAsset / ElementAsset**: brand or global fonts, stickers, light-effect overlays

### Provider fallback rules

These planned rules apply only to authorized providers (§2); ADR 0002 does not establish an independent subscription fallback budget.

1. Before each call, check the primary provider's ledger against its budget cap. If over the cap, use the fallback.
2. Quota or billing errors from a provider switch the rest of the batch to the fallback and notify the user.
3. Transient errors are retried with exponential backoff, then the variant falls back.
4. Each provider has its own concurrency limit. ADR 0002 recommends **Codex concurrency 1**, a conservative project setting, not measured capacity or an OpenAI quota.

## 5. Categories and default shot rules (editable in app)

The standard presets supply starting names and shot rules when approved from a suggestion or added manually. A custom proposal supplies its own names and editable rules. Creating a category and confirming a product against it happen in the same transaction.

| Category (AR) | EN | Default shot types |
|---|---|---|
| خاتم | Ring | On finger (hand pose), held between fingers, on plinth / ring box, macro on surface |
| خلخال | Anklet | On ankle (sand, stone step, water edge), flat lay on fabric, draped on prop, draped over curved prop |
| انسيال | Chain bracelet | On wrist, draped over curved prop, flat lay |
| Hand Chain | Hand chain | Worn on back of hand (fingers spread), flat lay. Tagged wrist or finger poses can be adapted when the same hand, wrist, and finger are visibly clear for the connection. |
| اسوره | Bangle | On wrist, on wrist (stacked), standing on plinth, on fabric |
| سلسله | Necklace / chain | On neck / collarbone, hung on prop or bust, held in hand, on draped fabric |
| سلسله احجار طبيعيه | Natural-stone necklace | On neck, natural props (raw stones, wood, botanicals), hung on prop or bust, flat lay |
| Brooch | Brooch | On lapel / blazer / scarf, close-up on fabric, on plinth |

## 6. Canvas editor

Any generated image (approved or not) can be opened in a Canva-style canvas to finish it professionally. Editing never changes the image's approval state.

### Decisions

| Topic | Decision |
|---|---|
| Engine | **Konva (react-konva)**: free, open source; we build the editor UI. |
| Document model | **Non-destructive**: the original image is kept; a design is versioned JSON (layers, adjustments, effects) with autosave, undo/redo and version history. |
| Rendering | The same document renders in the browser (editing) and on the server/worker (export, apply-to-batch), so outputs match. |
| Export | Uses the **latest edited version**; the original stays available (export or revert). |
| Sizes | **Free resize**: 4:5, 1:1, 9:16 or custom. Resize modes: crop/reposition, fit with background (color/blur), or AI extend. Layer positions are stored relatively so they reflow. |
| Fonts | Brand-kit fonts, a curated locally bundled set of Arabic + Latin Google Fonts, and one-off uploads from the editor. Full Arabic shaping and RTL / mixed-direction text. |
| AI edits | **Prompt + optional mask brush**, including AI relighting. Runs through the selected provider (Credits or Codex), subject to the gates in §2. The result becomes a new version, goes through product-fidelity QC, and shows the Credits/Codex badge and cost in the spend ledger. |
| Templates | Save a design as a **brand template** (text styles, logo, adjustments, effects, placeholders like price/SKU) and **apply it to a whole batch or selection**; then tweak images individually. |

Templates use the product's optional Arabic name, English name and price, alongside its SKU and confirmed category. A template keeps its saved formats and their safe areas. Bulk applications pin the selected generation attempts, reuse the metered product location for each attempt, and record each applied version so undo can preserve subsequent edits.

### v1 tools

- **Text:** font, size, color (brand swatches + picker), weight, alignment, line height, letter spacing, opacity, shadow, outline, gradient fill, curved text; brand text presets (heading / subheading / price).
- **Image adjustments:** exposure, brightness, contrast, highlights, shadows, warmth, saturation, vignette; crop / rotate / flip.
- **Light effects:** glow, sparkle on stones, light leaks, window / leaf shadow overlays with blend modes.
- **Elements:** shapes, lines, frames, brand logo, uploaded PNG/SVG stickers, bilingual price / CTA / "New" / "Sale" badges.
- **Workspace:** layers panel (reorder, lock, hide, group), snapping guides, align / distribute, zoom / pan, keyboard shortcuts (undo/redo, duplicate, nudge, delete, zoom).

## 7. Phases (milestones)

| Milestone | Outcome |
|---|---|
| **M0 · Spikes & Validation** | Done: #7 and #8 accepted in ADR 0001/0002, respectively. Quality and vision checking moved to the non-blocking live check #94. |
| **M1 · Foundations** | #77–#81: monorepo, Docker (Postgres + MinIO), schema, storage, AR/EN RTL shell, queue + worker, provider interfaces + adapters, spend ledger. |
| **M2 · Brands & References** | #82, #83: multi-brand design systems, category shot rules, reference library with editable style recipes. |
| **M3 · Products & Generation** | #84–#87 cover bulk product upload, category suggestion and confirmation, planning, prompts, batch setup, provider routing, QC, provenance and live progress. #94 uses the owner-present `pnpm eval:quality` command with Codex CLI at concurrency 1 in a dedicated local database. See the [live quality results](decisions/0003-live-check.md) and the [owner-present studio workflow](decisions/0004-owner-present-batches.md). |
| **M4 · Review & Export** | #88, #89: review grid, reject/regenerate, ZIP export, spend & usage dashboard, feedback loop. |
| **M5 · Canvas Editor** | #90–#93: Canva-style editor for any generated image: text & fonts, adjustments & lighting, effects, elements, AI edits, resize, versions, brand templates applied to batches, matching server-side export. |
| **M6 · Later** | #95: auth, hosting, e-commerce integration, native generation of more output formats. |

## 8. Risks

| Risk | Mitigation |
|---|---|
| Using a ChatGPT/Codex subscription for bulk client work may conflict with OpenAI terms or hit usage limits | ADR 0002's accepted Windows sample and closure waivers do not authorize bulk/client use. Account-specific terms/usage authorization and deployment evidence remain required (§2). |
| The model changes product details (stones, chain, setting) | Strict preservation prompt, category-matched references, QC, regeneration, mandatory review; non-blocking live quality/vision check #94 using Codex CLI only with the owner present, never the OpenAI API key |
| Wrong scale on worn shots | Category placement rules; QC checks scale; reject reasons feed back into recipes |
| Only one product angle | The model sees one view; prefer references with a similar viewing angle (recipe stores camera angle) |
| API funds or application budget cap run out mid-batch | Spend ledger + cap + intended fallback to an authorized provider, visible per image; automatic Codex fallback remains gated by §2. $100 is illustrative. |
| Codex CLI is slow or rate-limited | ADR 0002 recommends concurrency 1; sustained throughput, parallel behavior and timeout-path evidence remain unverified. Resumable jobs and progress remain planned; the Windows sample does not establish deployment readiness. |
| Pricing changes | Model IDs and per-image cost estimates live in config |
| Browser and server renders of a canvas design differ (fonts, filters, Arabic shaping) | One render module used by both; fonts registered on the server; visual regression tests on sample designs |
| A template covers the jewelry when applied to a batch | Templates define safe areas; product bounding box from vision is used to avoid placing layers over the piece; per-image review after apply |
| AI edits alter the product | AI edits go through the same product-fidelity QC and create a new version that can be reverted |

## 9. Open questions

- Actual API funds, effective limits and model entitlement before live use; the API-key classification and illustrative $100 premise are settled by [ADR 0001](decisions/0001-openai-access.md) (spike #7).
- Final OpenAI image model and measured fidelity/cost: ADR 0001 records candidate models, documented native 4:5 sizes and unmeasured planning estimates. Quality and vision structured-output checking moved to non-blocking #94, using Codex CLI only with the owner present, never the OpenAI API key; OpenAI adapter development uses mocks only. These checks do not block development.
- Codex deployment readiness: [ADR 0002](decisions/0002-codex-cli-provider.md) (spike #8) records the accepted Windows invocation/output path. Reliable collection, native aspect-ratio treatment, platform/timeout evidence, sustained throughput/parallel behavior and account-specific terms/usage authorization remain deployment questions; Linux/parallel measurements were waived for #8 closure only.
- E-commerce platform for later integration.
