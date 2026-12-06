# syntax=docker/dockerfile:1

# apps/worker (@vaz/worker) — long-running Node 26 durable worker container (R3.1).
#
# Multi-stage: the `build` stage installs the whole pnpm workspace and uses
# `pnpm deploy` to emit a self-contained, pruned deployment of just @vaz/worker
# and its (workspace + prod) dependencies; the `runtime` stage runs it as a
# non-root, long-running process. The @vaz/* packages are source-only (raw TS).
# `pnpm deploy` places them under node_modules, where Node's default TypeScript
# loader refuses to strip types, so typescript-loader.mjs explicitly applies
# Node's own transformer before evaluation. There is still no compile step.
#
# NOTE: `docker build` of this image was measured on Node 24 and Node 26 (spec 011,
# specs/011-node-26-runtime-upgrade/pdca/do.md). It is authored against the pnpm-deploy
# and Inngest Connect self-hosting references (docs/adr/0005-durable-workflow-engine.md
# §7/§9) and validated structurally via `docker compose config`. A live run that connects
# to Inngest Connect and crosses a restart is not yet exercised (durable E2E, Task 15).

ARG NODE_VERSION=26
# Must equal the `packageManager` version in the root package.json: this stage runs
# `pnpm install --frozen-lockfile` against the committed pnpm-lock.yaml, and a pnpm
# whose major does not match the lockfile format either refuses the frozen install or
# silently re-resolves it — neither of which is a reproducible image. Guarded by
# tests/repo/container-toolchain-pins.spec.ts, because nothing in the TS gate builds
# this image and the drift is therefore invisible until a deploy.
ARG PNPM_VERSION=12.26.0

# --- build: install the workspace, then prune to a standalone worker deploy ---
FROM node:${NODE_VERSION}-slim AS build
# An ARG declared before the first FROM is not visible inside a stage; re-declare it so
# the npm install below is pinned to the same version as `packageManager`.
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# The Node 26 image ships no corepack (verified on node:26-slim, ADR-0010), so install pnpm
# with npm. This image build no longer checks the packageManager +sha512; npm checks the
# registry's dist.integrity instead (ADR-0010, Consequences).
RUN npm install --global pnpm@${PNPM_VERSION}
WORKDIR /repo

# Copy the full workspace (node_modules excluded via .dockerignore): pnpm needs
# every member manifest + the lockfile to resolve the graph for a frozen install.
COPY . .
RUN pnpm install --frozen-lockfile

# Emit a self-contained deployment of @vaz/worker (workspace deps copied in,
# devDependencies dropped by --prod). /out is outside the workspace root as
# `pnpm deploy` requires.
RUN pnpm --filter=@vaz/worker deploy --prod /out

# --- runtime: minimal Node 26, non-root, long-running ---
FROM node:${NODE_VERSION}-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out .

# Drop privileges: the base `node` image ships a non-root `node` user.
USER node

# The worker connects OUTBOUND to the Inngest Connect gateway (engine:8289) and
# exposes no inbound port. The loader permits source-only @vaz/* packages in
# pnpm's deployed node_modules layout; start.ts then builds the Postgres/Redis
# stores + Inngest engine and connects via the Connect gateway (Task 13.9).
CMD ["node", "--import", "./register-typescript-loader.mjs", "src/start.ts"]
