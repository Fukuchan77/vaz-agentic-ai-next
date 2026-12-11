import { readFile } from "node:fs/promises";
import { parse } from "yaml";

/**
 * Spec 016 R9 guard (security review 2026-12-10, MEDIUM): `docker-compose.yml`
 * must not publish a port on all interfaces and must not ship a usable default
 * for a credential. A bare `"5432:5432"` listens on 0.0.0.0 (and Docker bypasses
 * the host firewall for published ports); `${POSTGRES_PASSWORD:-vaz}` is a
 * known-default superuser password. Either one reappearing is the regression.
 */

interface Service {
	ports?: string[];
	environment?: Record<string, string>;
	command?: string[];
}

const SECRET_NAMES = /PASSWORD|SIGNING_KEY|EVENT_KEY|SECRET/;

async function loadServices(): Promise<Record<string, Service>> {
	const source = await readFile(new URL("../../docker-compose.yml", import.meta.url), "utf8");
	const doc = parse(source) as { services: Record<string, Service> };
	return doc.services;
}

test("scans the compose services (guard is not vacuous)", async () => {
	const services = await loadServices();
	expect(Object.keys(services)).toEqual(
		expect.arrayContaining(["db", "redis", "engine", "worker", "sidecar"]),
	);
});

test("every published port is bound to 127.0.0.1", async () => {
	const services = await loadServices();
	const published = Object.entries(services).flatMap(([name, svc]) =>
		(svc.ports ?? []).map((port) => ({ name, port: String(port) })),
	);
	expect(published.length).toBeGreaterThan(0);
	for (const { name, port } of published) {
		expect(port, `${name} publishes ${port}`).toMatch(/^127\.0\.0\.1:/);
	}
});

test("no credential has a usable default and the required ones use a required-variable reference", async () => {
	const services = await loadServices();
	const secrets = Object.entries(services).flatMap(([name, svc]) =>
		Object.entries(svc.environment ?? {})
			.filter(([key]) => SECRET_NAMES.test(key))
			.map(([key, value]) => ({ name, key, value: String(value) })),
	);
	expect(secrets.length).toBeGreaterThan(0);
	for (const { name, key, value } of secrets) {
		// The sidecar key may default to empty (fail closed); nothing else may default at all.
		if (key === "AGENT_SERVICE_KEY") {
			expect(value, `${name}.${key}`).toBe("$" + "{AGENT_SERVICE_KEY:-}");
			continue;
		}
		expect(value, `${name}.${key}`).toMatch(/\$\{[A-Z_]+:\?/);
		expect(value, `${name}.${key}`).not.toMatch(/:-[^}]/);
	}
});

test("the DB and Redis URLs carry required passwords, and Redis starts with --requirepass", async () => {
	const services = await loadServices();
	expect(services.redis?.command).toContain("--requirepass");
	const urls = [
		services.worker?.environment?.DATABASE_URL,
		services.worker?.environment?.REDIS_URL,
		services.engine?.environment?.INNGEST_POSTGRES_URI,
		services.engine?.environment?.INNGEST_REDIS_URI,
	];
	for (const url of urls) {
		expect(url).toMatch(/\$\{(POSTGRES|REDIS)_PASSWORD:\?/);
	}
});
