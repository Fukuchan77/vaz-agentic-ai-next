import { agentServiceAuthHeaders } from "../src/agent-service-env";

/** Spec 016 R10: TS callers send the shared secret to services/agent as X-API-Key. */
describe("agentServiceAuthHeaders", () => {
	// Built at runtime: a literal key-shaped string in a test trips gitleaks.
	const key = "k".repeat(20);

	test("sends the trimmed key as X-API-Key", () => {
		expect(agentServiceAuthHeaders({ AGENT_SERVICE_KEY: `  ${key}  ` })).toEqual({
			"X-API-Key": key,
		});
	});

	test("sends nothing when unset or blank (the sidecar then answers 401)", () => {
		expect(agentServiceAuthHeaders({})).toEqual({});
		expect(agentServiceAuthHeaders({ AGENT_SERVICE_KEY: "" })).toEqual({});
	});

	test("rejects a key shorter than 16 characters", () => {
		expect(() => agentServiceAuthHeaders({ AGENT_SERVICE_KEY: "short" })).toThrow();
	});
});
