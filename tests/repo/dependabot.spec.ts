import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

/**
 * X-15 guard: `.github/dependabot.yml` must exist, cover every ecosystem this
 * workspace actually has (npm/pnpm workspace, the uv-managed Python sidecar,
 * GitHub Actions), and keep its `ignore:` list for the npm ecosystem in sync
 * with the majors AGENTS.md records as deliberately held back —
 * so a bump to one of those ranges in root `package.json` doesn't silently
 * leave a stale (or missing) `ignore:` entry behind. Modeled on
 * `fastapi-pydantic-ai-agent/tests/unit/test_dependabot_config.py`
 * (docs/cross-repo-adoption-backlog.md, X-15).
 */

interface DependabotUpdate {
	"package-ecosystem"?: string;
	directory?: string;
	directories?: string[];
	cooldown?: { "default-days"?: number };
	ignore?: Array<{ "dependency-name"?: string; versions?: string[] }>;
	groups?: Record<
		string,
		{
			patterns?: string[];
			"update-types"?: string[];
		}
	>;
}

interface DependabotDoc {
	updates?: DependabotUpdate[];
}

interface PackageJson {
	devDependencies?: Record<string, string>;
}

const ROOT = new URL("../../", import.meta.url);

// Deliberately-held-back majors (AGENTS.md): package.json pins the
// range below; dependabot.yml must ignore the next major and above.
const HELD_BACK: ReadonlyArray<{ name: string; heldMajor: number }> = [
	{ name: "@types/node", heldMajor: 26 },
];

/**
 * Every directory containing a `Dockerfile`, as a repo-root-relative Dependabot
 * `directories` path (leading slash, no trailing slash). Skips the directories a
 * Dependabot scan would never look in anyway, and which would otherwise make this walk
 * minutes long: dependency trees, build output and virtualenvs.
 */
const WALK_SKIP = new Set([".git", "node_modules", ".venv", ".next", "dist", "coverage"]);

async function findDockerfileDirs(dir = ROOT, prefix = ""): Promise<string[]> {
	const found: string[] = [];
	for (const entry of await readdir(fileURLToPath(dir), { withFileTypes: true })) {
		if (entry.isDirectory()) {
			if (WALK_SKIP.has(entry.name)) continue;
			found.push(
				...(await findDockerfileDirs(new URL(`${entry.name}/`, dir), `${prefix}/${entry.name}`)),
			);
		} else if (entry.name === "Dockerfile") {
			found.push(prefix === "" ? "/" : prefix);
		}
	}
	return found.sort();
}

async function loadDependabotConfig(): Promise<DependabotDoc> {
	const text = await readFile(new URL(".github/dependabot.yml", ROOT), "utf8");
	return parse(text) as DependabotDoc;
}

describe(".github/dependabot.yml (X-15)", () => {
	test("declares every ecosystem this workspace has (anti-false-green)", async () => {
		const doc = await loadDependabotConfig();
		const ecosystems = (doc.updates ?? []).map((u) => u["package-ecosystem"]);

		expect(doc.updates?.length).toBeGreaterThan(0);
		expect(ecosystems).toContain("npm");
		expect(ecosystems).toContain("uv");
		expect(ecosystems).toContain("github-actions");
		// Container base images resolve at `docker build` time and land in no lockfile,
		// so no audit job can see them; Dependabot is their only detection path. Added
		// 2026-09-22, after docker-compose.yml was found 26 minor releases behind on
		// `inngest/inngest` with nothing in CI able to notice.
		expect(ecosystems).toContain("docker");
		expect(ecosystems).toContain("docker-compose");
	});

	test("every directory holding a Dockerfile is covered by the docker ecosystem", async () => {
		const doc = await loadDependabotConfig();
		const dockerfileDirs = await findDockerfileDirs();
		const covered = new Set(
			(doc.updates ?? [])
				.filter((u) => u["package-ecosystem"] === "docker")
				.flatMap((u) => u.directories ?? (u.directory ? [u.directory] : [])),
		);

		// Anti-false-green: a walk that found no Dockerfile would make the diff below
		// trivially empty, which is the failure mode this whole file exists to prevent.
		expect(dockerfileDirs.length).toBeGreaterThan(0);
		expect(covered.size).toBeGreaterThan(0);

		expect(dockerfileDirs.filter((dir) => !covered.has(dir))).toEqual([]);
	});

	test("Python images: services/api on 3.14 (3.15 held), services/agent held on 3.13", async () => {
		// Each Python lane moves on its own
		// `.python-version`. services/api moved to 3.14 and must not drift to 3.15 while
		// onnxruntime/torch lack cp315 wheels; services/agent stays on 3.13. A shared docker
		// block can only express one Python ceiling, so services/api gets its own block.
		const doc = await loadDependabotConfig();
		const dockerBlocks = (doc.updates ?? []).filter((u) => u["package-ecosystem"] === "docker");
		const dirsOf = (u: DependabotUpdate) => u.directories ?? (u.directory ? [u.directory] : []);
		const pythonIgnore = (u: DependabotUpdate | undefined) =>
			(u?.ignore ?? []).find((entry) => entry["dependency-name"] === "python")?.versions;

		const apiBlocks = dockerBlocks.filter((u) => dirsOf(u).includes("/services/api"));
		const agentBlocks = dockerBlocks.filter((u) => dirsOf(u).includes("/services/agent"));
		expect(apiBlocks).toHaveLength(1);
		expect(agentBlocks).toHaveLength(1);
		expect(dirsOf(apiBlocks[0] as DependabotUpdate)).toEqual(["/services/api"]);
		expect(pythonIgnore(apiBlocks[0])).toEqual([">=3.15"]);
		expect(pythonIgnore(agentBlocks[0])).toEqual([">=3.14"]);

		const read = (path: string) => readFile(new URL(path, ROOT), "utf8");
		const [apiPin, agentPin, apiDockerfile, agentDockerfile] = await Promise.all([
			read("services/api/.python-version"),
			read("services/agent/.python-version"),
			read("services/api/Dockerfile"),
			read("services/agent/Dockerfile"),
		]);
		expect(apiPin.trim()).toBe("3.14");
		expect(agentPin.trim()).toBe("3.13");

		// Non-vacuous: both services/api stages (builder + runtime) must be found and follow
		// the pin, so a renamed or reshaped FROM line cannot pass by matching nothing.
		const apiFroms = apiDockerfile.match(/^FROM\s+\S+/gm) ?? [];
		expect(apiFroms).toHaveLength(2);
		for (const from of apiFroms) expect(from).toMatch(/python:3\.14-slim$/);
		const agentFroms = agentDockerfile.match(/^FROM\s+\S+/gm) ?? [];
		expect(agentFroms.length).toBeGreaterThan(0);
		for (const from of agentFroms) expect(from).toMatch(/python3\.13-/);
	});

	test("every package-registry ecosystem mirrors the 24h publish window", async () => {
		const doc = await loadDependabotConfig();
		// docs/dependency-policy.md §7: a bot must not propose a version newer than
		// `pnpm-workspace.yaml`'s `minimumReleaseAge: 1440` allows, and that binds every
		// registry-backed ecosystem rather than whichever blocks were written first.
		// `github-actions` is deliberately excluded — the policy governs package
		// registries, not action refs, and dependabot.yml says why in its own comment.
		const registryEcosystems = (doc.updates ?? []).filter(
			(u) => u["package-ecosystem"] !== "github-actions",
		);

		expect(registryEcosystems.length).toBeGreaterThan(0);

		const missing = registryEcosystems
			.filter((u) => u.cooldown?.["default-days"] !== 1)
			.map((u) => `${u["package-ecosystem"]}:${u.directory ?? u.directories?.join(",")}`);

		expect(missing).toEqual([]);
	});

	test("npm ecosystem ignores exactly the majors held back in package.json", async () => {
		const [doc, packageJsonText, workerPackageJsonText] = await Promise.all([
			loadDependabotConfig(),
			readFile(new URL("package.json", ROOT), "utf8"),
			readFile(new URL("apps/worker/package.json", ROOT), "utf8"),
		]);
		const packageJson = JSON.parse(packageJsonText) as PackageJson;

		const npmUpdate = doc.updates?.find((u) => u["package-ecosystem"] === "npm");
		expect(npmUpdate).toBeDefined();
		const ignoreByName = new Map(
			(npmUpdate?.ignore ?? []).map((entry) => [entry["dependency-name"], entry.versions ?? []]),
		);

		for (const { name, heldMajor } of HELD_BACK) {
			// Both workspaces pin @types/node to the runtime major (root and apps/worker).
			const workerPackageJson = JSON.parse(workerPackageJsonText) as PackageJson;
			for (const [label, manifest] of [
				["package.json", packageJson],
				["apps/worker/package.json", workerPackageJson],
			] as const) {
				const declaredRange = manifest.devDependencies?.[name];
				expect(declaredRange, `${name} must still be a devDependency of ${label}`).toBeDefined();
				expect(
					declaredRange,
					`${label}'s ${name} range must stay on major ${heldMajor} — ` +
						"update this test's HELD_BACK table (and the AGENTS.md bullet) if it changed on purpose",
				).toMatch(new RegExp(`^[~^]?${heldMajor}\\.`));
			}

			const versions = ignoreByName.get(name);
			expect(versions, `dependabot.yml must ignore ${name} >= ${heldMajor + 1}`).toEqual([
				`>=${heldMajor + 1}`,
			]);
		}
	});

	test("typescript compiler split: root TS 7, schemas TS 6, and Fallback hold in dependabot.yml", async () => {
		const [doc, rootPackageJsonText, schemasPackageJsonText] = await Promise.all([
			loadDependabotConfig(),
			readFile(new URL("package.json", ROOT), "utf8"),
			readFile(new URL("packages/schemas/package.json", ROOT), "utf8"),
		]);
		expect(rootPackageJsonText, "root package.json must be readable").toBeDefined();
		expect(schemasPackageJsonText, "packages/schemas/package.json must be readable").toBeDefined();

		const rootPackageJson = JSON.parse(rootPackageJsonText) as PackageJson;
		const schemasPackageJson = JSON.parse(schemasPackageJsonText) as PackageJson;

		// 1. Root TypeScript range must be ^7.
		const rootTs = rootPackageJson.devDependencies?.typescript;
		expect(rootTs, "root typescript must be a devDependency").toBeDefined();
		expect(rootTs, "root typescript range must be ^7.x").toMatch(/^[~^]?7\./);

		// 2. packages/schemas TypeScript must be 6.0.3 series
		const schemasTs = schemasPackageJson.devDependencies?.typescript;
		expect(schemasTs, "packages/schemas typescript must be a devDependency").toBeDefined();
		expect(schemasTs, "packages/schemas typescript must be 6.0.3").toMatch(/^[~^]?6\.0\.3/);

		// 3. Fallback hold in dependabot.yml: ignore entry has dependency-name: "typescript" with NO versions and NO update-types
		const npmUpdate = doc.updates?.find((u) => u["package-ecosystem"] === "npm");
		expect(npmUpdate).toBeDefined();

		const tsIgnore = (npmUpdate?.ignore ?? []).find(
			(entry) => entry["dependency-name"] === "typescript",
		);
		expect(tsIgnore, "dependabot.yml must contain an ignore entry for typescript").toBeDefined();
		expect(
			(tsIgnore as Record<string, unknown>).versions,
			"Fallback hold must not declare versions",
		).toBeUndefined();
		expect(
			(tsIgnore as Record<string, unknown>)["update-types"],
			"Fallback hold must not declare update-types",
		).toBeUndefined();
	});

	test("UI shadcn/Radix dependency group exists with correct members", async () => {
		const doc = await loadDependabotConfig();
		const npmUpdate = doc.updates?.find((u) => u["package-ecosystem"] === "npm");
		expect(npmUpdate, "npm ecosystem update block must exist").toBeDefined();

		const groups = npmUpdate?.groups ?? {};
		const uiGroup = groups["shadcn-ui"];
		expect(uiGroup, "npm groups must contain a 'shadcn-ui' group").toBeDefined();

		const patterns = uiGroup?.patterns ?? [];
		// All five packages must be listed — order is irrelevant
		expect(patterns).toContain("radix-ui");
		expect(patterns).toContain("class-variance-authority");
		expect(patterns).toContain("clsx");
		expect(patterns).toContain("tailwind-merge");
		expect(patterns).toContain("lucide-react");
		// tailwindcss must NOT be in this group (it has its own group)
		expect(patterns).not.toContain("tailwindcss");
		expect(patterns).not.toContain("@tailwindcss/*");
	});

	test("Tailwind dependency group exists and is separate from shadcn-ui group", async () => {
		const doc = await loadDependabotConfig();
		const npmUpdate = doc.updates?.find((u) => u["package-ecosystem"] === "npm");
		expect(npmUpdate, "npm ecosystem update block must exist").toBeDefined();

		const groups = npmUpdate?.groups ?? {};
		const twGroup = groups.tailwind;
		expect(twGroup, "npm groups must contain a 'tailwind' group").toBeDefined();

		const patterns = twGroup?.patterns ?? [];
		// Only tailwindcss and @tailwindcss/* — nothing else
		expect(patterns).toContain("tailwindcss");
		expect(patterns).toContain("@tailwindcss/*");
		// shadcn-ui members must NOT be in the tailwind group
		for (const pkg of [
			"radix-ui",
			"class-variance-authority",
			"clsx",
			"tailwind-merge",
			"lucide-react",
		]) {
			expect(patterns, `${pkg} must not be in the tailwind group`).not.toContain(pkg);
		}
	});

	test("UI dependency groups satisfy the 24h cooldown and minimum-release-age policy", async () => {
		const doc = await loadDependabotConfig();
		const npmUpdate = doc.updates?.find((u) => u["package-ecosystem"] === "npm");
		expect(npmUpdate, "npm ecosystem update block must exist").toBeDefined();
		// Groups inherit the block-level cooldown; the block must already declare one.
		expect(
			npmUpdate?.cooldown?.["default-days"],
			"npm block must have cooldown.default-days = 1 (24h)",
		).toBe(1);
	});

	test("shadcn-ui and tailwind groups are mutually exclusive (no shared patterns)", async () => {
		const doc = await loadDependabotConfig();
		const npmUpdate = doc.updates?.find((u) => u["package-ecosystem"] === "npm");
		const groups = npmUpdate?.groups ?? {};
		const uiPatterns = new Set(groups["shadcn-ui"]?.patterns ?? []);
		const twPatterns = new Set(groups.tailwind?.patterns ?? []);

		const shared = [...uiPatterns].filter((p) => twPatterns.has(p));
		expect(shared, "shadcn-ui and tailwind groups must have no shared patterns").toEqual([]);
	});

	test("both uv lanes declare the 24h exclude-newer window and their lock records it", async () => {
		// The 24h window mirrors pnpm `minimumReleaseAge` and the Dependabot cooldown. It is declared
		// in pyproject so the lock always carries `[options] exclude-newer-span`; otherwise a
		// developer-level uv config rewrites the lock on every `uv lock`/`uv sync`.
		for (const lane of ["services/agent", "services/api"]) {
			const pyproject = await readFile(new URL(`${lane}/pyproject.toml`, ROOT), "utf8");
			const lock = await readFile(new URL(`${lane}/uv.lock`, ROOT), "utf8");
			expect(pyproject, lane).toMatch(/^exclude-newer = "24 hours"$/m);
			expect(lock, lane).toMatch(/^exclude-newer-span = "PT24H"$/m);
		}
	});

	test("services/api no longer holds opentelemetry-instrumentation-fastapi (logfire admits OTel 1.45)", async () => {
		// The hold existed because logfire 5.1.1 capped opentelemetry-sdk at <1.45.0, which
		// blocked instrumentation 0.66b* (it needs opentelemetry-api 1.45). Lifted
		// 2026-10-24 once logfire 5.3.0 admitted OTel 1.45 and the lock moved to 0.66b*
		// (opentelemetry-api GHSA-xcq7-p3pf-p88h is fixed in 1.45.1). Re-add the ignore
		// entry only if a future logfire cap blocks the OTel family again.
		const doc = await loadDependabotConfig();
		const apiUv = (doc.updates ?? []).filter(
			(u) => u["package-ecosystem"] === "uv" && u.directory === "/services/api",
		);
		expect(apiUv).toHaveLength(1);
		const hold = (apiUv[0]?.ignore ?? []).find(
			(entry) => entry["dependency-name"] === "opentelemetry-instrumentation-fastapi",
		);
		expect(hold).toBeUndefined();

		const lock = await readFile(new URL("services/api/uv.lock", ROOT), "utf8");
		const locked = (name: string) =>
			lock.match(new RegExp(`^name = "${name}"\\nversion = "([^"]+)"`, "m"))?.[1];
		// Non-vacuous: the package must be found in the lock, or the match would pass
		// against undefined.
		expect(locked("opentelemetry-instrumentation-fastapi")).toMatch(/^0\.(6[6-9]|[7-9]\d)b/);
	});

	test("npm, services/agent uv and github-actions group minor/patch last (named groups match first)", async () => {
		const doc = await loadDependabotConfig();
		const targets = [
			(u: DependabotUpdate) => u["package-ecosystem"] === "npm" && u.directory === "/",
			(u: DependabotUpdate) => u["package-ecosystem"] === "uv" && u.directory === "/services/agent",
			(u: DependabotUpdate) => u["package-ecosystem"] === "github-actions",
		];
		for (const match of targets) {
			const block = (doc.updates ?? []).find(match);
			expect(block, "ecosystem block must exist").toBeDefined();
			const names = Object.keys(block?.groups ?? {});
			// Dependabot assigns a dependency to the first matching group, so a catch-all that is
			// not last would swallow the named sets (ai-sdk, shadcn-ui, tailwind, codeql-action).
			expect(names.at(-1), `${block?.["package-ecosystem"]} ${block?.directory}`).toBe(
				"minor-and-patch",
			);
			const group = block?.groups?.["minor-and-patch"];
			expect(group?.patterns).toEqual(["*"]);
			expect(group?.["update-types"]).toEqual(["minor", "patch"]);
		}
	});
});
