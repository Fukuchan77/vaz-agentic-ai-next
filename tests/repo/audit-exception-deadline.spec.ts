import { readFile } from "node:fs/promises";

/**
 * Every `pip-audit --ignore-vuln` carries a re-evaluation deadline, and every
 * deadline is a review day: the 1st or 3rd Wednesday of a month
 * (docs/dependency-policy.md §10). Expiry is not checked here, so CI does not
 * turn red just because a date passed.
 */
const read = (path: string) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

const isReviewDay = (date: string): boolean => {
	const day = new Date(`${date}T00:00:00Z`);
	const n = day.getUTCDate();
	return day.getUTCDay() === 3 && (n <= 7 || (n >= 15 && n <= 21));
};

test("isReviewDay accepts only the 1st and 3rd Wednesday", () => {
	expect(["2027-01-06", "2027-01-20"].every(isReviewDay)).toBe(true);
	expect(["2027-01-05", "2027-01-13", "2027-01-27", "2027-01-21"].some(isReviewDay)).toBe(false);
});

test("every ignored advisory has an active ledger row with a review-day deadline", async () => {
	const ids = [
		...new Set(
			[...(await read("mise.toml")).matchAll(/^run = .*$/gm)].flatMap(([line]) =>
				[...line.matchAll(/--ignore-vuln (\S+?)(?=[\s"])/g)].map((m) => m[1] ?? ""),
			),
		),
	];
	expect(ids.length).toBeGreaterThan(0);

	const active = (await read("docs/dependency-policy.md"))
		.split("\n")
		.filter((line) => line.startsWith("|") && line.includes("維持中"));
	for (const id of ids) {
		// The ledger abbreviates sibling ids, e.g. `CVE-2026-45830` / `-45831`.
		const suffix = `\`${id.slice(id.lastIndexOf("-"))}\``;
		const row = active.find((line) => line.includes(id) || line.includes(suffix));
		const deadline = row?.match(/再評価期限 (\d{4}-\d{2}-\d{2})/)?.[1];
		expect(deadline, id).toBeDefined();
		expect(isReviewDay(deadline ?? ""), `${id}: ${deadline}`).toBe(true);
	}
});

test("deadlines written in mise.toml are review days", async () => {
	const dates = [...(await read("mise.toml")).matchAll(/re-evaluate by (\d{4}-\d{2}-\d{2})/g)].map(
		(m) => m[1] ?? "",
	);
	expect(dates.length).toBeGreaterThan(0);
	expect(dates.filter((date) => !isReviewDay(date))).toEqual([]);
});
