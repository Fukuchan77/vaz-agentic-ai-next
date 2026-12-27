import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { supervisorPlanSchema } from "@vaz/schemas/workflows";
import { JobDetail } from "@/features/jobs/JobDetail";
import { Jobs } from "@/features/jobs/Jobs";

/** The `/jobs` and `/jobs/:id` screens over a mocked `fetch`. */

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const jobId = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const stepId = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const summary = { id: jobId, status: "suspended", createdAt: "2026-01-01T00:00:00.000Z" };

afterEach(() => {
	vi.unstubAllGlobals();
});

test("lists jobs and submits a plan the server schema accepts", async () => {
	const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
		init?.method === "POST"
			? Response.json({ jobId }, { status: 202 })
			: Response.json({ jobs: [summary] }),
	);
	vi.stubGlobal("fetch", fetchMock);
	const user = userEvent.setup();
	render(<Jobs />);

	expect(await screen.findByRole("link", { name: jobId })).toBeTruthy();
	expect(screen.queryByText("承認待ち")).not.toBeNull();

	await user.type(screen.getByLabelText("目的"), "goal");
	await user.type(screen.getByLabelText(/調査クエリ/), "query");
	await user.type(screen.getByLabelText("文書作成の指示"), "write it");
	await user.click(screen.getByRole("button", { name: "ジョブを投入" }));

	const body = fetchMock.mock.calls.find(([, init]) => init?.method === "POST")?.[1]?.body;
	const plan = supervisorPlanSchema.parse(JSON.parse(String(body)));
	expect(plan.steps.map((step) => step.task.kind)).toEqual(["rag-research", "document-generation"]);
	expect(push).toHaveBeenCalledWith(`/jobs/${jobId}`);
});

test("offers sign-in when the list is refused", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response(null, { status: 401 })),
	);
	render(<Jobs />);

	expect(await screen.findByRole("link", { name: "サインイン" })).toBeTruthy();
});

test("shows status, progress and the approval form of a suspended job", async () => {
	const stepStart = {
		jobId,
		ts: "2026-01-01T00:00:00.000Z",
		type: "step-start",
		stepId,
		kind: "document-generation",
	};
	vi.stubGlobal(
		"fetch",
		vi.fn(async (url: string) => {
			if (!url.endsWith("/stream")) {
				return Response.json({ ...summary, pendingStepIds: [stepId] });
			}
			// Left open, as a job waiting for approval is.
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(stepStart)}\n\n`));
				},
			});
			return new Response(body);
		}),
	);
	render(<JobDetail jobId={jobId} />);

	expect(await screen.findByText("document-generation を開始")).toBeTruthy();
	expect(await screen.findByRole("button", { name: "承認" })).toBeTruthy();
	expect(screen.queryByText("承認待ち")).not.toBeNull();
});
