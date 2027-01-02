import { readFile } from "node:fs/promises";
import { parse } from "yaml";

/**
 * Guard: local development neither reports to outside services nor listens on
 * the network by default. Each setting is silent when it goes missing.
 */

const read = (path: string) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("the Inngest engine has telemetry turned off", async () => {
	const { services } = parse(await read("docker-compose.yml")) as {
		services: Record<string, { image?: string; environment?: Record<string, string> }>;
	};
	const engines = Object.values(services).filter((svc) => svc.image?.startsWith("inngest/"));
	expect(engines.length).toBeGreaterThan(0);
	for (const svc of engines) {
		expect(svc.environment?.DO_NOT_TRACK).toBe("1");
	}
});

test("mise turns the pydantic-ai version check off", async () => {
	expect(await read("mise.toml")).toMatch(/^PYDANTIC_AI_NO_VERSION_CHECK = "1"$/m);
});

test("every default `next dev` entry point listens on loopback only", async () => {
	const commands = (
		await Promise.all(["mise.toml", "scripts/up.sh", "apps/web/package.json"].map(read))
	)
		.join("\n")
		.split("\n")
		.filter((line) => /\bnext dev\b.*--port/.test(line))
		// `dev:lan` is the explicit opt-out.
		.filter((line) => !line.includes("--hostname 0.0.0.0"));
	expect(commands).toHaveLength(3);
	for (const command of commands) {
		expect(command).toContain("--hostname 127.0.0.1");
	}
});
