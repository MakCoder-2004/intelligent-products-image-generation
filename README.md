# Intelligent Products Image Generation

An AI pipeline that turns plain jewelry product photos into on-brand Instagram showcase images (4:5). Each image follows a curated reference style and the brand's design system.

**Status:** planning. No code yet.

- 📄 Full plan: [docs/PLAN.md](docs/PLAN.md)
- 🤖 For AI agents (Codex, Claude, …): start with [AGENTS.md](AGENTS.md)
- ✅ Testing standards: [docs/TESTING.md](docs/TESTING.md): browser verification first, few high-value automated tests
- 🗂️ Work tracking: milestones **M0 to M6**, each with an epic issue that links to its tickets.

## At a glance

- **Stack:** Next.js (App Router, TypeScript) + Node worker · PostgreSQL + MinIO (Docker) · pg-boss queue
- **Image providers:** OpenAI (credits) and Codex CLI. Chosen per batch with automatic fallback, and each image shows which one made it.
- **Vision (recipes, categories, QC):** selectable provider
- **UI:** bilingual Arabic / English with RTL
- **Canvas editor:** Canva-style finishing for any generated image (text, fonts, lighting, effects, AI edits, resize, brand templates applied to whole batches)
- **Categories:** خاتم · خلخال · انسيال · Hand Chain · اسوره · سلسله · سلسله احجار طبيعيه · Brooch
