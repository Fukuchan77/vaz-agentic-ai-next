import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JobEvent } from "@vaz/schemas/workflows";
import { ApprovalPanel } from "@/features/jobs/ApprovalPanel";

/**
 * Unit coverage for `ApprovalPanel`: the HITL approve / reject /
 * edit-args UI. It takes events and pending step ids as props, so this
 * exercises its own derivation and its POST to `/api/jobs/:id/approve`.
 */

const jobId = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const stepId = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

const stepStart: JobEvent = {
	jobId,
	ts: "2026-01-01T00:00:00.000Z",
	type: "step-start",
	stepId,
	kind: "rag-research",
};

function completionFor(id: string): JobEvent {
	return { jobId, ts: "2026-01-01T00:00:05.000Z", type: "completion", stepId: id };
}

function approvalErrorFor(id: string, reason: string): JobEvent {
	return {
		jobId,
		ts: "2026-01-01T00:00:05.000Z",
		type: "error",
		stepId: id,
		message: `Approval ${reason} for step "${id}".`,
		code: reason,
	};
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
	fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
	vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

function renderPanel(events: JobEvent[] = [], pendingStepIds: string[] = []) {
	return render(<ApprovalPanel jobId={jobId} events={events} pendingStepIds={pendingStepIds} />);
}

describe("ApprovalPanel", () => {
	test("shows the idle message when no step is awaiting approval", () => {
		renderPanel();
		expect(screen.queryByText(/承認待ちのステップはありません/)).not.toBeNull();
	});

	test("renders the approval form for a step the server reports as pending", () => {
		renderPanel([stepStart], [stepId]);
		expect(screen.queryByText(/rag-research/)).not.toBeNull();
		expect(screen.queryByText(new RegExp(stepId))).not.toBeNull();
		expect(screen.getByRole("button", { name: "承認" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "拒否" })).toBeTruthy();
	});

	test("renders no form for a started step that is not pending", () => {
		renderPanel([stepStart]);
		expect(screen.queryByRole("button", { name: "承認" })).toBeNull();
		expect(screen.queryByText(/承認待ちのステップはありません/)).not.toBeNull();
	});

	test("renders no form once the step is no longer pending", () => {
		renderPanel([stepStart, completionFor(stepId)]);
		expect(screen.queryByRole("button", { name: "承認" })).toBeNull();
	});

	test("submits approve with edited args from the approve button", async () => {
		const user = userEvent.setup();
		renderPanel([stepStart], [stepId]);

		await user.type(screen.getByLabelText(/引数/), '{{"to":"user@example.com"}');
		await user.click(screen.getByRole("button", { name: "承認" }));

		expect(fetchMock).toHaveBeenCalledWith(
			`/api/jobs/${jobId}/approve`,
			expect.objectContaining({
				method: "POST",
				body: JSON.stringify({
					toolCallId: stepId,
					decision: "approve",
					args: { to: "user@example.com" },
				}),
			}),
		);
	});

	test("submits reject without an args key from the reject button", async () => {
		const user = userEvent.setup();
		renderPanel([stepStart], [stepId]);

		await user.type(screen.getByLabelText(/引数/), "this text is ignored on reject");
		await user.click(screen.getByRole("button", { name: "拒否" }));

		expect(fetchMock).toHaveBeenCalledWith(
			`/api/jobs/${jobId}/approve`,
			expect.objectContaining({
				method: "POST",
				body: JSON.stringify({ toolCallId: stepId, decision: "reject" }),
			}),
		);
	});

	test("shows an error and does not submit when approving invalid JSON", async () => {
		const user = userEvent.setup();
		renderPanel([stepStart], [stepId]);

		await user.type(screen.getByLabelText(/引数/), "{{ not json");
		await user.click(screen.getByRole("button", { name: "承認" }));

		expect(fetchMock).not.toHaveBeenCalled();
		expect(screen.queryByText(/有効な JSON/)).not.toBeNull();
	});

	test("shows an error when the submit API fails", async () => {
		fetchMock.mockResolvedValue(new Response(null, { status: 500 }));
		const user = userEvent.setup();
		renderPanel([stepStart], [stepId]);

		await user.click(screen.getByRole("button", { name: "承認" }));

		expect(await screen.findByText(/送信エラー/)).not.toBeNull();
	});

	test("shows the denial reason when an approval-rejected error is detected", () => {
		renderPanel([stepStart, approvalErrorFor(stepId, "rejected")]);

		expect(screen.queryByRole("button", { name: "承認" })).toBeNull();
		expect(screen.queryByText(/rejected/)).not.toBeNull();
	});

	test("falls back to a generic error display for errors unrelated to approval", () => {
		renderPanel([
			stepStart,
			{ jobId, ts: "2026-01-01T00:00:05.000Z", type: "error", stepId, message: "boom" },
			{ jobId, ts: "2026-01-01T00:00:06.000Z", type: "error", message: "The job failed." },
		]);

		expect(screen.queryByText("boom")).not.toBeNull();
	});
});
