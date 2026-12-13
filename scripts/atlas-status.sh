#!/usr/bin/env bash
#
# atlas-status.sh — live status of the six repositories for docs/ATLAS.md.
#
# Read-only: prints open PR count and the PRs merged in the last 30 days (and how
# many of those came from Dependabot) per repository, via the GitHub REST API.
# `docs/ATLAS.md` holds the stable facts (role, class, entry points); this script
# prints the part that goes stale. Needs an authenticated `gh`.
#
set -euo pipefail

REPOS=(
	vaz-agentic-ai-next
	next-agentic-stack
	pydantic-ai-sandbox
	from-genai-to-agentic-ai
	secure-dev-roadmap
	genai-lab-ts
)
OWNER="Fukuchan77"
SINCE="$(date -u -d '30 days ago' +%F 2>/dev/null || date -u -v-30d +%F)"

printf '%-28s %6s %12s %10s\n' repository open merged-30d dependabot
for repo in "${REPOS[@]}"; do
	open="$(gh api "repos/${OWNER}/${repo}/pulls?state=open&per_page=100" --jq length)"
	merged="$(gh api "search/issues?q=repo:${OWNER}/${repo}+is:pr+is:merged+merged:>=${SINCE}&per_page=1" --jq .total_count)"
	bot="$(gh api "search/issues?q=repo:${OWNER}/${repo}+is:pr+is:merged+merged:>=${SINCE}+author:app/dependabot&per_page=1" --jq .total_count)"
	printf '%-28s %6s %12s %10s\n' "${repo}" "${open}" "${merged}" "${bot}"
	sleep 2 # the search API allows only a few requests a minute
done
