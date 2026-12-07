# Intelligent Products Image Generation

An AI pipeline that turns plain jewelry product photos into on-brand Instagram showcase images (4:5). Each image follows a curated reference style and the brand's design system.

**Status:** foundation scaffold.

- 📄 Full plan: [docs/PLAN.md](docs/PLAN.md)
- [Private server setup, migration and rollback](docs/SERVER.md)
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

## Local setup

Install Node.js 24 or newer with Corepack, and Docker with Compose. From the repository root:

```text
docker compose up -d --wait
cp .env.example .env
corepack pnpm i
corepack pnpm dev
```

In PowerShell, use `Copy-Item .env.example .env` to copy the environment file.

- [Web app](http://localhost:3000)
- [Postgres and storage status](http://localhost:3000/dev/health)
- [MinIO console](http://localhost:9001), using the S3 credentials in `.env`
