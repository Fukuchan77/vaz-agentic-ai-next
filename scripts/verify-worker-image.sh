#!/usr/bin/env bash
# Build the apps/worker image and prove every worker module loads inside it
# (spec 012). Used by tests.yml's `worker-image` job and `mise run worker:image`.
#
# Why this exists: nothing in `mise run check` builds apps/worker/Dockerfile, and the
# worker loads source-only @vaz/* TypeScript through a hand-written loader that only
# matters inside the `pnpm deploy` layout (node_modules, where Node refuses to strip
# types). A loader, pin or dependency regression is therefore invisible to unit tests
# and shows up only when the container starts. See docs/adr/0010-worker-typescript-loader.md.
#
# What it proves: `docker build` succeeds, and in the *runtime* image every
# `src/*.ts` of the worker (and, transitively, the @vaz/* packages and the third-party
# SDKs they import) loads with `--throw-deprecation` and no environment variables.
# What it does not prove: a live run against Postgres / Redis / Inngest.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

IMAGE="${WORKER_IMAGE_TAG:-vaz-worker:ci}"

# Anti-false-green (same idea as X-3): the in-container count must equal the number of
# source modules in the repo, and that number must be > 0, so an emptied or mis-copied
# `src/` cannot pass as "all 0 modules loaded".
expected=$(find apps/worker/src -maxdepth 1 -name '*.ts' | wc -l | tr -d ' ')
if [ "$expected" -eq 0 ]; then
	echo "no apps/worker/src/*.ts found — nothing to verify" >&2
	exit 1
fi

docker build -f apps/worker/Dockerfile -t "$IMAGE" .

# Importing a module only evaluates it. start.ts guards its boot behind
# `import.meta.main`, so importing it opens no connections.
loader_script='
import { readdir } from "node:fs/promises";
const files = (await readdir("src")).filter((f) => f.endsWith(".ts")).sort();
for (const f of files) await import(new URL(`./src/${f}`, `file://${process.cwd()}/`).href);
console.log(`all-loaded ${files.length}`);
'

output=$(docker run --rm --entrypoint node "$IMAGE" \
	--throw-deprecation \
	--import ./register-typescript-loader.mjs \
	--input-type=module --eval "$loader_script")
echo "$output"

if [ "$(printf '%s\n' "$output" | tail -n 1)" != "all-loaded $expected" ]; then
	echo "expected 'all-loaded $expected' from the container" >&2
	exit 1
fi
