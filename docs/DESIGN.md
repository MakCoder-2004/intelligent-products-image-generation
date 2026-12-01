# Design system: Soft Studio

Every screen in `apps/web` must match the Soft Studio prototype. "Match" means pixel-perfect: the same layout, spacing, sizes, radii, colors, type, states and copy structure, in Arabic (RTL) and English. If a ticket needs something the prototype doesn't show, build it from the tokens and components below. Don't invent a new look.

## Where the design lives

| Source | What it is | Who can open it |
|---|---|---|
| [Prototype canvas](https://claude.ai/artifact/4pmgwf7ULhDu4612VCwxRu) | Live, clickable screens. Pages: *App screens*, *Design system*, *Style exploration* (rejected directions A and B, kept for history). | People the owner has shared it with |
| [`docs/design/screens/`](design/screens/) | The source of every artboard (`*.dc.html`). All styles are inline, so exact px values, colors and states can be read directly. | Everyone with the repo, including agents |
| [`docs/design/tokens.json`](design/tokens.json) | Every color, font, type step, radius, space, size, shadow and motion value | Everyone |

If the canvas and the repo copy disagree, the repo copy wins until someone updates both.

The `.dc.html` files are design references, not app code. They run on the design canvas runtime (`support.js`, `{{holes}}`, `<sc-for>`, `<dc-import>`). Read them for values and structure, then rebuild them as React components. Don't copy them into the app.

## Screens → tickets

Link format: `https://claude.ai/artifact/4pmgwf7ULhDu4612VCwxRu#artboard-<Name>`. The repo file is `docs/design/screens/<Name>.dc.html` (the Review board is `SoftStudio` on the canvas and `Review.dc.html` in the repo).

| Screen | Canvas board | Tickets |
|---|---|---|
| App frame + nav rail | `Rail`, `Overview` | #79 |
| Overview (EN) | `Overview` | #79 (shell), later home page |
| Overview (AR, RTL) | `OverviewAr` | #79: the reference for Arabic, RTL and font switching |
| Products & upload | `Products` | #84 |
| New batch | `BatchNew` | #86 |
| Batch progress | `BatchRun` | #87, #86 (event types) |
| Review | `SoftStudio` → `Review.dc.html` | #88, #87 |
| References & style recipe | `References` | #83 (incl. re-extract action) |
| Brand kit | `Brands` | #82 |
| Categories & shot rules | `Categories` | #82 |
| Canvas editor | `Canvas` | #90–#93 |
| Spend & usage | `Spend` | #89, #80 (cap fields) |
| Export dialog | `Export` | #89, #93 |
| Foundations | `Foundations` | all UI tickets |
| Components | `Components` | all UI tickets |
| Image placeholder | `Shot` | prototype only. The app shows real images. |

## Foundations

All values are in [`tokens.json`](design/tokens.json). Generate CSS variables from it (#79) and use the variable names in components. Never use a raw hex.

**Color roles**
- **Canvas `#ECEEF2`**: the window background. Content sits on white **panels** (radius 20, shadow `panel`) separated by a **12 px gutter**.
- **Ink**: `ink` for text, `ink-muted` / `ink-subtle` for secondary text. Every text color passes 4.5:1 on its surface.
- **Accent tangerine `#FF6B2C`** is only for the primary action, the selection ring, the active nav item and the focus ring. Text on accent is always `on-accent #1A0E08`, never white.
- **Provider identity is fixed.** Credits is always **indigo** (`credits*`) and Codex always **teal** (`codex*`). They appear as a labelled pill and never rely on color alone. Never use accent or a status color for a provider.
- **Status** (success, warning, danger) always comes with a word or an icon.
- **Charts** use `credits` and `codex-chart` (validated for color-vision deficiency), with a 2 px gap between stacked segments.

**Type**
- **Fonts:**
  - Geist for UI text.
  - Geist Mono for every number, SKU, price, cost, count and keyboard hint.
  - IBM Plex Sans Arabic when the language is `ar`.
  - Bundle all three locally (`next/font`), not from a CDN.
- **Scale:** display 40 · title-1 26 · title-2 17 · section 15 · body 13 · label/caption 12 · micro 11. Headings use negative tracking (see tokens).
- **Brand fonts** (for example Fraunces or Noto Kufi Arabic in the Brand kit) are content inside designs. They are never used for app UI.

**Shape and space**
- **Radius:** chip 7 · segment 9 · control 12 · image 14 · card 16 · image card 18 · panel 20 · dialog 24.
- **Spacing:** 4-px steps. Panel padding 20–24 · card padding 14–16 · gaps 8 / 12 / 16.
- **Control heights:** 32 for segmented and filter controls, 40 by default, 48 for the hero call to action. Touch targets are at least 44 px.
- **Elevation:**
  - `panel` for resting panels.
  - `hover` with a −2 px lift for image cards.
  - `floating` for the dark command bar.
  - `dialog` for modals over the `scrim`.

**Layout**
- **Frame:** rail 64 px, then main panel (fluid), then an optional inspector panel (about 340 px).
- The canvas editor replaces the rail with a top bar and a tool strip.
- Overview, Products, batch setup, and Review use a compact guidance panel for the next action. The panel links to the specific step when work is blocked or ready to continue.
- The canvas opens on Poster layouts. Each layout previews the current photo with brand colors and typography. The photo-led layouts look for a low-detail corner and choose a light or dark brand type color. The collection layout uses paper margins to give photography its own panel. Layers and the selected layer's controls remain in a separate inspector. Preview expands the artboard and hides guides and editing controls.
- Every layout must wrap at narrow widths.

**RTL**
- Logical properties only: `inset-inline-*`, `padding-inline`, `margin-inline-*`, `ms-*` / `me-*`, `text-align: start/end`. No `left` / `right` and no `translateX` centering.
- Numbers, SKUs, prices and file names stay LTR inside RTL text.
- Arrows and back chevrons flip.

**Icons and motion**
- **Icons:** Lucide (`lucide-react`), 1.8 px stroke, 16 or 20 px, `currentColor`. Icon-only buttons need an `aria-label`.
- **Motion:** 160 ms ease for hover and state changes. "Rendering" states pulse at 1.4 s. Honor `prefers-reduced-motion`.

## Components

The `Components` board is the reference. The core set:

| Component | Spec |
|---|---|
| Button | Primary (accent), Strong (ink), Secondary (white + border), Ghost, Destructive (danger text + danger border), Icon (40×40). Primary weight 600, others 500. Disabled state uses `fill-muted` / `ink-disabled`. |
| Segmented control | `fill-muted` track, radius 12, padding 4. The active segment is white, radius 9, with the `segment-on` shadow. Optional count badge in mono. |
| Filter chips | 32 px high, radius 10. Selected = ink background with white text. |
| Inputs | 40 px, radius 12, 1 px `border`, label 12/500 `ink-2` above. Error state: `danger` border plus a 3 px `danger-soft` ring and a message. |
| Switch | 40×24, accent when on, `control-off` when off. |
| Provider pill | 11/600, pill radius. Credits: `credits-soft` / `credits-text`. Codex: `codex-soft` / `codex-text`. On images it sits on a 92 % opaque version of that color with an 8 px backdrop blur. |
| QC score | Mono 11, radius 7. ≥ 85 → success colors, otherwise danger colors. |
| Status chip | Pill, 12/500, always with a word (Rendering, Queued, Rate-limited, Ready, …). |
| Image card | 6 px padding, radius 18, 4:5 image at radius 14. States: default (1 px ring), selected (2 px accent ring + `accent-tint`), decided (corner check / cross), rendering (pulse placeholder). |
| KPI tile | `surface-subtle`, radius 16, label 12, value mono 28. The headline money tile is dark (`chrome`). |
| Progress | Ring (40 px, 5 px stroke, accent) · bar (8 px, radius 4) · provider split bar (credits / codex). |
| Command bar | Dark floating pill (`chrome`, radius 18) with keyboard hints: A approve, R reject, G regenerate, E edit. |
| Inspector | Floating white panels on the canvas: preview, provenance grid (provider, model, cost, attempts), QC. |
| Dialog | Max width 600, radius 24, footer on `surface-hover` with the primary action at the end. |

## Prototype content is sample data

- **Sample data:** the brand "Kite & Co.", the products, prices (`[PRICE]`), numbers and the generic categories (Skincare, Home, …) are sample data. They show that the product isn't tied to one industry. The real category seed is still what [PLAN.md](PLAN.md) §5 and #82 define.
- **Images:** product images are drawn placeholders (`Shot`). The app shows real images.
- **Translations:** only Overview has a full Arabic board. Every other screen follows the same mirroring rules, and its Arabic copy comes from the i18n message files.

## Changing the design

Change the canvas and `docs/design/` in the same PR, and say so in the PR. Tokens are only added in `tokens.json`, never inline.
