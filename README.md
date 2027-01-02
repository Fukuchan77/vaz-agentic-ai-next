<h1 align="center">VAZ-Agentic-AI-Next</h1>

<p align="center">
  <b>English</b> | <a href="README.ja.md">日本語</a>
</p>

<p align="center">
  A bleeding-edge AI application repository architecture, blending modern frontend performance with seamless AI orchestration.
</p>

---

At its core (**VAZ**), the project harmonizes **V**ercel AI SDK for robust LLM streaming, Next.js 16 **A**pp Router for unified server/client architecture, and **Z**od v4 for rigorous runtime type validation — across a pnpm monorepo of two apps and seven source-only `@vaz/*` packages, plus two independent Python services: an optional document-parsing/evaluation sidecar and a standalone agent API lane.

By eliminating boilerplate optimization via the React Compiler and leveraging a lightning-fast, Rust-powered toolchain (Turbopack, Biome, and Vitest), this repository achieves the absolute pinnacle of developer experience and production execution speed.

### Tech Stack

| Area                    | Technology                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| AI toolkit               | [Vercel AI SDK 7](https://ai-sdk.dev) (`ai` + `@ai-sdk/react`)                                                                                 |
| LLM providers            | [Anthropic Claude](https://www.anthropic.com) (`@ai-sdk/anthropic`) / [OpenAI](https://openai.com) (`@ai-sdk/openai`) / local LLM via [Ollama](https://ollama.com) (`@ai-sdk/openai-compatible`) |
| Framework                | [Next.js 16](https://nextjs.org) App Router (Turbopack)                                                                                        |
| Compiler                 | [React Compiler](https://react.dev/learn/react-compiler) (automatic memoization)                                                               |
| Runtime validation       | [Zod v4](https://zod.dev)                                                                                                                      |
| Language                 | [TypeScript 7](https://www.typescriptlang.org)                                                                                                 |
| Lint / Format            | [Biome 2.5+](https://biomejs.dev)                                                                                                              |
| Unit testing             | [Vitest 5](https://vitest.dev) + [Testing Library](https://testing-library.com)                                                                |
| E2E testing              | [Playwright](https://playwright.dev) (Chromium / WebKit)                                                                                        |
| UI components            | [shadcn/ui](https://ui.shadcn.com) + [Tailwind CSS v4](https://tailwindcss.com) (Carbon retired, [ADR-0008](docs/adr/0008-ui-component-standard.md)) |
| Database                 | [PostgreSQL](https://www.postgresql.org) + [pgvector](https://github.com/pgvector/pgvector) via [Drizzle ORM](https://orm.drizzle.team)        |
| Durable workflow engine  | [Inngest](https://www.inngest.com) (self-hosted, drives `apps/worker`)                                                                          |
| Auth                     | [Auth.js](https://authjs.dev) (`next-auth@5`; Entra ID / Google Workspace)                                                                      |
| Package manager          | [pnpm 12](https://pnpm.io)                                                                                                                     |
| Task runner / toolchain  | [mise](https://mise.jdx.dev) (Node 26 LTS + pnpm 12 + `uv` + gitleaks pinned)                                                                    |

### Where to start (learning path)

This repository is the production hub, not a first tutorial. The sibling repositories feed it and
form a reading order (each links to the next; prose is never duplicated):

| Step | Repository | What you get |
| --- | --- | --- |
| 0 | [`from-genai-to-agentic-ai`](https://github.com/Fukuchan77/from-genai-to-agentic-ai) `security/` | Security fundamentals (optional, can run in parallel; formerly `secure-dev-roadmap`) |
| 1 | [`from-genai-to-agentic-ai`](https://github.com/Fukuchan77/from-genai-to-agentic-ai) `labs/genai-lab-ts` | 8 hands-on stages: LLM calls to approval-gated tools (formerly `genai-lab-ts`) |
| 2 | [`from-genai-to-agentic-ai`](https://github.com/Fukuchan77/from-genai-to-agentic-ai) | 19-module learning path (RAG, workflows, agents, evals) |
| 3 | **this repository** | Production decisions (ADRs), defenses and operations; start at [`docs/guide/`](docs/guide/README.md) |

Beta lanes that try the next versions first: [`next-agentic-stack`](https://github.com/Fukuchan77/next-agentic-stack) (TypeScript) and
[`pydantic-ai-sandbox`](https://github.com/Fukuchan77/pydantic-ai-sandbox) (Python). Their results reach the hub only through
[`docs/dependency-policy.md`](docs/dependency-policy.md) §8.

### Getting Started

Prerequisite: [mise](https://mise.jdx.dev) installed (it provides Node 26 LTS, pnpm 12, `uv`, and gitleaks, all pinned in `mise.toml`; `package.json#packageManager` is the source of truth for the exact pnpm build).

```bash
mise install                    # Node 26 / pnpm 12 / uv / gitleaks
pnpm install                    # install dependencies (also activates git hooks)
cp .env.example .env.local      # set provider/auth values; host URLs use localhost
mise run up                     # compose infra -> db:migrate -> dev server (http://localhost:3000)
mise run down                   # stop the infra again (data volumes are kept)
```

`mise run up` runs `scripts/up.sh`: it starts the compose infra (Postgres, Redis, Inngest, worker),
applies the idempotent DB migration, then runs the Next.js dev server in the foreground. The infra and
the migration are required for anything beyond a bare chat round-trip (RAG ingest, durable jobs, approval flows all need Postgres/Redis/Inngest
running). Plain chat only needs an `AI_PROVIDER` + provider credential in `.env.local`;
OIDC login needs the `AUTH_*` variables documented in `.env.example`. `POST /api/chat` and
`POST /api/jobs` require a signed-in session by default (ADR-0013): without an IdP
tenant, add `AUTH_REQUIRED=false` to `.env.local` for local development. Rate limits
(`RATE_LIMIT_*`) apply either way. The Python sidecar
(`services/agent`, needed for `--via-parser` ingest and tier2 evals) is opt-in behind a
compose profile: `docker compose --env-file .env.local --profile sidecar up -d`.

Neither `db:migrate` nor Next.js (which only looks under `apps/web`) reads the root `.env.local`, so
`scripts/up.sh` loads it for both, inside its own process.
Keep it scoped that way: values exported into your interactive shell take precedence over
`.env.local` for both `scripts/up.sh` and `docker compose`, so later edits would be silently ignored.

### Choosing an AI provider

The chat API resolves its language model at request time from environment variables
(validated with Zod — see `packages/schemas/src/env.ts`):

| Variable            | Default                     | Description                           |
| ------------------- | --------------------------- | -------------------------------------- |
| `AI_PROVIDER`       | `anthropic`                 | `anthropic`, `openai`, or `ollama`    |
| `ANTHROPIC_API_KEY` | —                           | Required when `AI_PROVIDER=anthropic` |
| `ANTHROPIC_MODEL`   | `claude-opus-5-5`           | Claude model ID                       |
| `OPENAI_API_KEY`    | —                           | Required when `AI_PROVIDER=openai`    |
| `OPENAI_MODEL`      | `gpt-6-sol`                 | OpenAI model ID                       |
| `OLLAMA_BASE_URL`   | `http://localhost:11434/v1` | Ollama's OpenAI-compatible endpoint   |
| `OLLAMA_MODEL`      | `granite4.2:latest`             | Balanced default; override per workload |

OpenAI:

```bash
AI_PROVIDER=openai OPENAI_API_KEY=… pnpm dev
```

The provider only changes the chat / supervisor / judge model. Embeddings stay on
`AI_EMBEDDING_PROVIDER` (Ollama only), because the RAG corpus dimension is DDL-fixed.

Local LLM (no API key needed):

```bash
ollama pull granite4.2:latest
AI_PROVIDER=ollama pnpm dev
```

Default is `granite4.2:latest`. Under resource limits set `OLLAMA_MODEL` to
`granite4.2:3b` / `gemma4:e2b`; for higher quality use `gemma4:e4b`.

### Tasks

Tasks are managed with **mise** (`mise.toml` is the source of truth); direct `pnpm`/`uv`
equivalents also work.

| Purpose                       | mise                        | Notes                                                    |
| ------------------------------ | ----------------------------- | ---------------------------------------------------------- |
| Dev server (Turbopack)          | `mise run dev`               | `apps/web`; 127.0.0.1 only (`mise run dev:lan` for the LAN)       |
| Production build                | `mise run build`             | `apps/web`, `NODE_ENV=production`                         |
| Serve production build          | `mise run start`             | `apps/web`                                                |
| Unit tests (watch)              | `mise run test`              | all Vitest projects (`web` / `worker` / `packages` / `repo`)       |
| Unit tests (once)               | `mise run test:run`          | all Vitest projects                                       |
| Coverage                        | `mise run test:coverage`     | lines/functions ≥ 80%                                     |
| E2E tests                       | `mise run test:e2e`          | Playwright                                                 |
| E2E vs local Ollama             | `mise run test:e2e:ollama`   | includes a real chat round-trip against local Ollama       |
| Lint / format check             | `mise run lint`              | Biome, whole workspace                                     |
| Lint / format fix               | `mise run lint:fix`          |                                                             |
| Hardcoded-model-ID gate         | `mise run lint:model-ids`    | fails the build if a model ID leaks outside `@vaz/config`  |
| Type check                      | `mise run typecheck`         | `pnpm -r run typecheck` (each workspace member)            |
| Dependency audit                | `mise run audit`             | `pnpm audit --audit-level=moderate`                        |
| Bundle size budget              | `mise run size`              | `.size-limit.json` (JS 420 kB / CSS 4.0 kB, brotli); needs `mise run build` |
| Apply DB baseline DDL           | `mise run db:migrate`        | `packages/db/drizzle/*.sql` → `DATABASE_URL`, idempotent   |
| **Aggregate quality gate**      | `mise run check`             | lint + typecheck + test:run + audit + lint:model-ids       |
| Python sidecar quality gate     | `mise run py:check`          | `services/agent`; NOT a dependency of `check`      |
| Python API quality gate         | `mise run api:check`         | `services/api`; NOT a dependency of `check`        |
| Regenerate FastAPI TS types     | `mise run openapi:gen`       | `agent-service.ts`, `api-service.ts`, SSE-event schema     |

### Project Structure

A monorepo of two apps over seven source-only `@vaz/*` packages, plus two independent
Python services. **[AGENTS.md](AGENTS.md) is the source of truth for the full tree and dependency
graph — this section is a summary and must not drift from it.**

```text
apps/web/          # Next.js app (@vaz/web) — chat UI, /api/chat, /api/jobs
apps/worker/        # @vaz/worker — Inngest durable job runner
packages/
  schemas/           # @vaz/schemas — Zod contracts (env, chat, workflows, RAG)
  db/                 # @vaz/db — Drizzle schema + drizzle/ migrations (schema-only, no pg)
  config/             # @vaz/config — resolveModel, logger, telemetry, allowlists
  tools/              # @vaz/tools — chat tool definitions (HITL demo)
  rag/                # @vaz/rag — ingest, retrieve (pgvector queries)
  agents/             # @vaz/agents — createChatAgent, createSupervisorWorkflow
  evals/              # @vaz/evals — tier1 unit evals + tier3 LLM judge + nightly run
services/agent/    # Python sidecar (FastAPI) — /eval/*, /parse; stateless, opt-in
services/api/      # Standalone Python agent API lane with an independent quality gate
```

### Git Hooks (quality gates)

`pnpm install` activates the checked-in hooks in `.githooks/` (via `core.hooksPath`):

- **pre-commit** — staged-diff secret scan (gitleaks) → `biome check` → `tsc --noEmit` (all
  workspace members) → `vitest run` → `pnpm audit` → hardcoded-model-ID gate
  (`scripts/forbid-model-ids.sh`) → the `services/api` leg (only when `services/api/` is staged)
- **pre-push** — only the `services/api` leg (Ollama-gated local tests and evals, and only when a
  pushed commit touches `services/api/`). Browser E2E is not run here: the `e2e` job in
  `tests.yml` (Chromium + WebKit) is the single E2E gate. To exercise the real local-LLM chat
  round-trip, run `mise run test:e2e:ollama` by hand (it is not in CI either).

Do not use `--no-verify` or disable the hooks. In an emergency it needs `Fukuchan77`'s explicit approval for that one operation; record why and what was skipped in the PR, and let CI run the same checks.

### Supply-Chain Hardening

Configured in `pnpm-workspace.yaml`:

- `minimumReleaseAge: 1440` — never resolve versions published less than 24h ago (mitigates freshly-published malicious releases)
- `allowBuilds` — dependency install scripts are blocked by default; every decision is recorded explicitly (all currently `false`)
- pnpm itself is version-pinned via `mise.toml`
- CI runs `pnpm install --frozen-lockfile` + `pnpm audit --audit-level=moderate`

### CI

Runner usage is kept deliberately small: the checked-in git hooks are the first line of
defense, and GitHub Actions verifies what merges rather than every intermediate push.
Workflows fire on **pushes to `main` and on pull requests** (not on feature-branch pushes);
anything that calls a real model is manual or opt-in.

- **tests** (`main` + PR) — `lint` (hardcoded-model-ID gate → `biome check` → `tsc --noEmit`),
  `unit` (`vitest run --coverage`), `audit` (`pnpm audit`),
  `e2e`, `bundle-size`, and `worker-image` run independently; `gate` is the single required
  status check and fails if any of the six jobs fails. `worker-image` builds
  `apps/worker/Dockerfile` and imports every worker module inside the image
  (`mise run worker:image`, needs Docker; no live Postgres/Redis/Inngest run). `bundle-size` builds `apps/web` and runs `size-limit`
  against `.size-limit.json`. The `e2e` job runs Chromium + WebKit without infra and is the only E2E gate; the
  local-Ollama chat round-trip is a manual `mise run test:e2e:ollama`
- **python** (`main` + PR) — `services/agent`'s `mise run py:check`; path-filtered to only
  run when `services/agent/**` changes
- **api** (`main` + PR) — `services/api`'s `mise run api:check` plus its live Redis lane;
  path-filtered to `services/api/**` and its workflow inputs
- **security-daily** (`cron "0 17 * * *"` + manual) — daily scheduled workflow:
  audits the pnpm workspace, `services/agent`, and `services/api` dependency locks in separate
  jobs, and runs a full-history gitleaks scan, catching newly published advisories or new
  detection rules even on days with no commits
- **codeql** (`main` + PR + weekly `cron "24 18 * * 0"` + manual) — CodeQL SAST for
  `javascript-typescript`, `python` and `actions` (workflow files; `build-mode: none`); findings land in GitHub Code
  scanning, and the weekly run catches new query rules against unchanged code
- **dependency-review** (PR only) — diffs base vs. head dependency manifests and fails on
  `moderate`+ advisories, matching the `pnpm audit` / `pip-audit` severity floor
- **eval-pr** (PR, opt-in) — tier3 LLM-judge eval gate; runs only on PRs carrying the
  **`run-eval`** label (it calls a real model per golden-set case). Skips gracefully
  without a provider API key
- **eval-nightly** (`workflow_dispatch` only) — golden-set eval run with a cost cap and
  before/after regression comparison. Despite the name it is no longer scheduled; trigger
  it by hand before a release or after a prompt/model/tool change

### For AI Coding Agents

Repository-specific conventions live in [AGENTS.md](AGENTS.md). Documentation is organized by
role (learning guide, ADRs, cross-cutting reviews) — see [docs/README.md](docs/README.md) for
the map and the single-source-of-truth rules.

The pre-001 root `src/`/`tests/` layout was migrated into `apps/web`; see
[ADR-0003](docs/adr/0003-consolidation-direction.md) and
[ADR-0014](docs/adr/0014-repository-structure.md) for the decision records.

## ⚖️ License

[MIT](LICENSE)
