Base: 610e5f3e8e4fab6800911e5713b246df4dd52d4d

# Threat Model — vaz-agentic-ai-next

Built from scratch on 2026-12-10 (no prior threat model existed). Static reading only.

## 1. System Overview

An agentic-AI platform: a chat agent with RAG and a human-in-the-loop (HITL) gated destructive tool,
plus durable multi-step supervisor jobs.

| Component | Path | Role |
|-----------|------|------|
| Web app (Next.js 16 App Router) | `apps/web/src/app/api/**/route.ts`, `apps/web/src/lib/*` | Public HTTP surface: chat, jobs, approvals, job SSE, `services/api` relay. Auth.js OIDC (JWT session) |
| Worker | `apps/worker/src/*` | Runs supervisor plans as Inngest durable functions; publishes `JobEvent`s to Redis |
| Agent core | `packages/agents/src/*` | `streamText` orchestration, tool-approval policy, RAG context delimiting, audit hook |
| Tools | `packages/tools/src/*` | `sendEmail` (destructive, `needsApproval` + `RECIPIENT_ALLOWLIST`), `getCurrentTime` |
| RAG | `packages/rag/src/*` | pgvector retrieval tool + operator-run ingest CLI |
| Schemas / config / db | `packages/schemas`, `packages/config`, `packages/db` | Zod request contracts, env parsing, role allow-list, Drizzle tables |
| Python sidecar | `services/agent/app/*` (port 8000) | Stateless `/parse` (Docling) and `/eval/*` (LLM judge) |
| Python API lane | `services/api/app/*` (port 8001) | FastAPI + Pydantic AI agent/RAG; X-API-Key auth |
| Local infra | `docker-compose.yml` | Postgres+pgvector, Redis, Inngest engine, worker, optional sidecar (dev topology) |

## 2. Deployment Intent

Intent: PRODUCTION

Criteria 2–4 fail: Dockerfiles exist (`apps/worker/Dockerfile`, `services/agent/Dockerfile`,
`services/api/Dockerfile`), runtime entry points exist (`apps/worker/src/start.ts`,
`services/*/app/main.py`), and components live under `src/` and `app/`. Credentials and audit data
below are `CRITICAL`/`STANDARD`.

## 3. Trust Boundaries

| # | Boundary | Location | Untrusted input |
|---|----------|----------|-----------------|
| B1 | `POST /api/chat` | `apps/web/src/app/api/chat/route.ts:26` | Full client-supplied UIMessage history (user + assistant roles; part types on a per-role allow-list, so no `file` / `source-url` URL fetch; part contents loose). Session and rate limit per ADR-0013 |
| B2 | `POST /api/jobs` | `apps/web/src/app/api/jobs/route.ts:32` | Supervisor plan (≤ `MAX_PLAN_STEPS`=20), `Idempotency-Key` header (becomes `jobId`), no auth required |
| B3 | `POST /api/jobs/:id/approve` | `apps/web/src/app/api/jobs/[id]/approve/route.ts:59` | jobId path param, strict approval body incl. edited `args` |
| B4 | `GET /api/jobs/:id/stream` | `apps/web/src/app/api/jobs/[id]/stream/route.ts:38` | jobId path param; replays stored events, then relays Redis channel content |
| B4a | `GET /api/jobs`, `GET /api/jobs/:id` | `apps/web/src/app/api/jobs/route.ts`, `apps/web/src/app/api/jobs/[id]/route.ts` | jobId path param; own jobs only. With `AUTH_REQUIRED=false` (refused in production), ownerless jobs are readable and approvable without a session |
| B5 | `POST /api/agent-api/stream` | `apps/web/src/app/api/agent-api/stream/route.ts:39` | `{ message }` (≤32k), signed-in only; upstream SSE frames validated |
| B6 | Auth.js session → role | `apps/web/src/lib/auth.ts:75` | IdP id_token claims (email → `ADMIN_EMAILS`) |
| B7 | LLM output → tool calls | `packages/agents/src/chat-agent.ts:287`, `packages/agents/src/approval-policy.ts:179` | Model-chosen tool name/input, steered by user text or retrieved corpus |
| B8 | RAG corpus → prompt | `packages/agents/src/prompt.ts:104` | Ingested document text (indirect prompt injection) |
| B9 | Inngest event → worker | `apps/worker/src/inngest.ts:56`, `apps/worker/src/main.ts:447` | `JobRequest` / approval event data (anyone holding the event key or reaching the engine) |
| B10 | Redis pub/sub → SSE | `apps/worker/src/publisher.ts`, B4 | Channel messages (anyone reaching Redis) |
| B11 | `services/agent` `/parse`, `/eval/*` | `services/agent/app/routes/parse.py:39`, `services/agent/app/routes/eval.py:42` | Multipart upload; eval triples; **no auth dependency** |
| B12 | `services/api` `/v1/*` | `services/api/app/deps/auth.py:45`, `services/api/app/api/v1/rag.py:27` | X-API-Key, chat/RAG bodies |
| B13 | Env / config | `packages/schemas/src/env.ts`, `services/*/app/config*` | Operator-controlled (trusted) |

## 4. Threat Actors & Vectors

| Actor | Reaches |
|-------|---------|
| Unauthenticated internet user | B1, B2 (both accept anonymous requests), B11 if the sidecar port is reachable |
| Authenticated member (any IdP user in the tenant) | B1–B5 (incl. B4a); B3/B4 for jobs it owns or `userId: null` jobs |
| Malicious document author (RAG corpus) | B8 → B7 (indirect prompt injection toward `sendEmail`) |
| Network-adjacent attacker (same LAN as a dev box / cluster) | B9, B10, Postgres, B11 via compose ports bound on all interfaces with dev defaults |
| Holder of the shared `API_SERVICE_KEY` | B12 (single principal) |
| Compromised dependency (supply chain) | All runtimes; covered by `dependency-security-refresh`, out of scope here |

## 5. High-Risk Assets

| Asset | Tag |
|-------|-----|
| LLM provider keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) and the spend they authorise | CRITICAL |
| `AUTH_SECRET`, `TOOL_APPROVAL_SECRET`, `API_SERVICE_KEY`, `INNGEST_SIGNING_KEY` / `INNGEST_EVENT_KEY` | CRITICAL |
| Outbound email capability (`sendEmail`) — irreversible external action | CRITICAL |
| `audit_log`, `job`, `job_step` tables (approval integrity, token budget) | STANDARD |
| RAG corpus integrity (pgvector `chunk` rows) | STANDARD |
| Job event streams (per-user job output) | STANDARD |
| Worker / sidecar availability | STANDARD |
| Telemetry spans (no raw prompts by contract) | LOW_CRITICALITY |
