# Security Decision Ledger

Outcomes of dependency and scanner triage, so a periodic `dependency-security-refresh` run does not
re-triage the same finding from scratch. A row carries its decision forward until its `Recheck when`
condition occurs, the resolved version or location changes, the advisory changes (severity raised,
range widened, new exploit or KEV listing), or the basis of the verdict moves. A `FIXED` advisory
that reappears is a regression.

This ledger only skips re-investigation. It never feeds `--ignore-vuln`, `auditConfig.ignoreGhsas`
or any other scanner suppression; those stay where they are recorded with their own retirement
conditions ([`pnpm-workspace.yaml`](../../pnpm-workspace.yaml) `auditConfig`, and the
`api:audit` task in [`mise.toml`](../../mise.toml)). No secret values are ever written here.

`Decision` is one of `FIXED`, `REJECTED` (false positive), `ACCEPTED_RISK`, or `DEFERRED`.

| ID (aliases) | Package / file | Affected range or location | Decision | Evidence | Decided (who, date) | Recheck when |
|--------------|----------------|----------------------------|----------|----------|---------------------|--------------|
| GHSA-ghv9-86vm-4v8m | `cross-spawn` (`pnpm-lock.yaml`) | `>=7.0.0 <7.1.0`; resolved 7.0.6 via `@ai-sdk/react > @ai-sdk/mcp` (web) and `inngest > … > rimraf > glob > foreground-child` (worker) | FIXED | Semver-compatible lockfile refresh to 7.1.2 (published 2026-11-29); `pnpm why cross-spawn -r` shows a single 7.1.2 copy; `pnpm audit --audit-level=moderate` and `osv-scanner` no longer report it | dependency-security-refresh run, 2026-12-01 | The advisory reappears in `pnpm audit` / `osv-scanner` |
| semgrep `python.lang.security.audit.logging.logger-credential-leak.python-logger-credential-disclosure` | `services/api/app/deps/auth.py` | Lines 74, 85, 93 (`logger.warning` on missing / non-ASCII / wrong API key) | REJECTED | Each call formats only `request_id`; the key value and `settings.api_key` are never passed to the logger (the rule matches on the word "API key" in the message text) | User, 2026-12-01 | A log call in `auth.py` gains an argument derived from the presented key or `settings.api_key`, or the flagged lines move |
| trivy DS-0026 (no HEALTHCHECK) | `apps/worker/Dockerfile`, `services/agent/Dockerfile` | Whole image | DEFERRED | LOW availability hygiene; no attacker-controlled path. Liveness is not part of either image today | User, 2026-12-01 | 2027-03-01, or when container orchestration / compose health checks are revisited |
| semgrep supply-chain hygiene: `dependabot-missing-cooldown` (×7), `pnpm-trust-policy`, `pnpm-block-exotic-sub-dependencies`, `pnpm-minimum-release-age`, `uv-missing-dependency-cooldown` (×2) | `.github/dependabot.yml`, `pnpm-workspace.yaml`, `services/agent/pyproject.toml` | Repository policy settings | DEFERRED | Policy changes, not vulnerabilities. `minimumReleaseAge: 1440` already enforces a 24h floor for pnpm; the rest is to be proposed as a separate PR | User, 2026-12-01 | That PR is merged or rejected, or 2027-03-01 |
| security review 2026-12-10 (HIGH x2, MEDIUM x2, LOW x1) | `apps/web/src/app/api/{jobs,chat}/route.ts`, `docker-compose.yml`, `services/agent/app/routes/{eval,parse}.py` | Anonymous cost-bearing routes; dev compose exposure; unauthenticated sidecar routes | FIXED | Spec 016 (`specs/016-security-review-remediation/`) and ADR-0013; the access guard, caps, compose loopback binding and `X-API-Key` gate have unit and repo-guard tests | Fukuchan77 (chose to fix all findings), 2026-12-10 | A finding in `.sdd/reviews/security-review-20261210.md` reappears, or `AUTH_REQUIRED=false` is proposed for production |
