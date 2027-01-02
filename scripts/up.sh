#!/usr/bin/env bash
#
# up.sh — one-command local start for the hub (ADR-0014 C0).
#
# Runs the three README quick-start steps in order: compose infra (db / redis /
# engine / worker), the idempotent DB migration, then the Next.js dev server in
# the foreground. It adds no new behavior of its own: every step is the command
# the README already documents, so `mise run up` and the manual steps cannot
# drift apart.
#
# Needs `.env.local` (copy `.env.example`; compose refuses to start without the
# required secrets). `mise run down` stops the infra again.
#
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [[ ! -f .env.local ]]; then
	echo "[up] .env.local is missing. Run: cp .env.example .env.local, then fill in the values." >&2
	exit 1
fi

echo "[up] 1/3 docker compose up (db, redis, engine, worker)"
docker compose --env-file .env.local up -d --wait

echo "[up] 2/3 db:migrate (idempotent)"
(
	set -a
	# shellcheck disable=SC1091
	. ./.env.local
	set +a
	pnpm --filter @vaz/db run migrate
)

echo "[up] 3/3 web dev server (http://localhost:${PORT:-3000})"
# Next.js only reads env files under apps/web, so hand it .env.local here. The
# export stays inside this script's process.
set -a
# shellcheck disable=SC1091
. ./.env.local
set +a
exec pnpm --filter @vaz/web exec next dev --port "${PORT:-3000}" --hostname 127.0.0.1
