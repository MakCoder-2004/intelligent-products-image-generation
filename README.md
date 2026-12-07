# Intelligent Products Image Generation

An AI pipeline that turns plain jewelry product photos into on-brand Instagram showcase images (4:5). Each image follows a curated reference style and the brand's design system.

Run a local studio with simulated providers, or deploy a private Linux studio with persistent workers. Each installation has its own database, image storage and credentials. Repository access does not grant access to a running studio.

- 📄 Full plan: [docs/PLAN.md](docs/PLAN.md)
- [Private server setup, migration and rollback](docs/SERVER.md)
- 🤖 For AI agents (Codex, Claude, …): start with [AGENTS.md](AGENTS.md)
- ✅ Testing standards: [docs/TESTING.md](docs/TESTING.md): browser verification first, few high-value automated tests
- 🗂️ Work tracking: milestones **M0 to M6**, each with an epic issue that links to its tickets.

## At a glance

- **Stack:** Next.js (App Router, TypeScript) + Node worker · PostgreSQL + MinIO (Docker) · pg-boss queue
- **Image providers:** OpenAI and Codex adapters. Live owner batches use Codex for generation and QC with paid fallback disabled.
- **Vision (recipes, categories, QC):** selectable provider
- **UI:** bilingual Arabic / English with RTL
- **Canvas editor:** Canva-style finishing for any generated image (text, fonts, lighting, effects, AI edits, resize, brand templates applied to whole batches)
- **Categories:** خاتم · خلخال · انسيال · Hand Chain · اسوره · سلسله · سلسله احجار طبيعيه · Brooch

## Local setup

Install Node.js 24 with Corepack and Docker with Compose. For a **new local installation**, run these commands from the repository root. If you already have a studio, keep its environment file and follow the [migration guide](docs/SERVER.md) before moving data.

```text
cp .env.example .env
docker compose up -d --wait postgres minio
docker compose run --rm minio-init
corepack pnpm install --frozen-lockfile
corepack pnpm db:migrate
corepack pnpm seed:demo
corepack pnpm dev
```

In PowerShell, use `Copy-Item .env.example .env` to copy the environment file.

The optional seed creates a sample brand and categories. Upload your own products and references. Keep the default fake mode for development. Never commit your environment file, database dumps, private photos or Codex login. Run `corepack pnpm verify` against disposable development services.

- [Web app](http://localhost:3000)
- [Postgres and storage status](http://localhost:3000/dev/health)
- [MinIO console](http://localhost:9001), using the S3 credentials in `.env`
