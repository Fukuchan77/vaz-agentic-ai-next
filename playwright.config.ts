import { defineConfig, devices } from "@playwright/test";

const PORT = process.env.PORT ?? "3000";

export default defineConfig({
	testDir: "./apps/web/tests/e2e",
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 2 : 0,
	workers: process.env.CI ? 1 : undefined,
	reporter: "html",
	use: {
		baseURL: `http://localhost:${PORT}`,
		trace: "on-first-retry",
	},
	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"] },
		},
		{
			// Safari engine. Firefox was dropped (spec 013): it could not start in the
			// cloud sandbox and crashed under Playwright 1.65 axe runs.
			name: "webkit",
			use: { ...devices["Desktop Safari"] },
		},
	],
	webServer: {
		// Invoke Next directly instead of through `pnpm --filter ... exec`. pnpm 12
		// detaches the Next child into a separate process group, so Playwright kills
		// only the pnpm wrapper during teardown and waits forever while Next keeps
		// port 3000 open. Keeping Next in Playwright's process group makes teardown
		// deterministic and prevents a stale server from poisoning the next run.
		command: `node node_modules/next/dist/bin/next ${process.env.CI ? "start" : "dev"} --port ${PORT}`,
		cwd: "apps/web",
		url: `http://localhost:${PORT}`,
		reuseExistingServer: !process.env.CI,
		// Generous timeout to allow for Next.js's initial compilation.
		timeout: 120_000,
		env: {
			...process.env,
			// Fixed, non-secret value so hitl-approval.spec.ts's forged-approval case
			// is deterministic regardless of the developer's shell env (a real
			// deployment secret belongs in TOOL_APPROVAL_SECRET, never here) — see
			// packages/agents/src/chat-agent.ts's experimental_toolApprovalSecret wiring.
			TOOL_APPROVAL_SECRET: "e2e-fixed-test-secret-not-for-production-use",
			// E2E has no IdP tenant, so run the cost-bearing routes anonymously (spec 016
			// / ADR-0013). The rate limits still apply; they are raised so a whole suite
			// from one IP is not throttled. Production never sets these.
			AUTH_REQUIRED: "false",
			// CI serves the build with `next start` (NODE_ENV=production), where AUTH_REQUIRED=false
			// is otherwise refused. Test-only; a deployment never sets it.
			E2E_ALLOW_ANONYMOUS: "true",
			RATE_LIMIT_CHAT_PER_WINDOW: "100000",
			RATE_LIMIT_JOBS_PER_WINDOW: "100000",
		},
	},
});
