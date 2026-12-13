import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Spec reference rule (constitution 2.6.0, R-B): shipped code, config and docs
 * never cite spec paths, spec numbers or requirement IDs. Specs are a work
 * record; what a reader needs lives in the docs or an ADR.
 *
 * Exempt: the spec records themselves, the `.sdd/` records, the append-only
 * cross-repo review and its backlog, the constitution (its revision history is
 * history), and this guard.
 */

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const EXEMPT = [
	/^specs\//,
	/^\.sdd\/(?:specs|reviews)\//,
	/^\.sdd\/memory\/constitution\.md$/,
	/^docs\/cross-repo-adoption-(?:review|backlog)\.md$/,
	/^tests\/repo\/no-spec-references\.spec\.ts$/,
	/^pnpm-lock\.yaml$/,
	/\.lock$/,
	/\.(?:png|jpe?g|gif|ico|svg|woff2?)$/,
];

/** A spec path, a numbered spec, or a requirement ID (`R5.1`, `Req 4.3`). */
const REFERENCE =
	/specs\/(?:0\d\d|archive)|\bspecs?[ `]*0\d\d\b|\bReq(?:uirement)?s? \d+\.\d+|\bR\d{1,2}\.\d{1,2}\b/;

function trackedFiles(): string[] {
	return execFileSync("git", ["ls-files", "-z"], { cwd: REPO_ROOT, maxBuffer: 64 * 1024 * 1024 })
		.toString("utf8")
		.split("\0")
		.filter(Boolean);
}

describe("no spec references in shipped files", () => {
	const scanned = trackedFiles().filter((f) => !EXEMPT.some((re) => re.test(f)));

	test("scans a non-empty set of files", () => {
		expect(scanned.length).toBeGreaterThan(100);
	});

	test("no file cites a spec path, number or requirement ID", () => {
		const offenders: string[] = [];
		for (const file of scanned) {
			let text: string;
			try {
				text = readFileSync(resolve(REPO_ROOT, file), "utf8");
			} catch {
				continue;
			}
			if (text.includes("\0")) continue;
			text.split("\n").forEach((line, i) => {
				if (REFERENCE.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim().slice(0, 100)}`);
			});
		}
		expect(offenders).toEqual([]);
	});
});
