import { GET as getJob } from "@/app/api/jobs/[id]/route";
import { GET as listJobsRoute } from "@/app/api/jobs/route";

/** `GET /api/jobs` and `GET /api/jobs/:id`; `@/lib/jobs` is mocked. */

const { authorizeJobAccess, resolveJobCaller, listJobs, findJobDetail } = vi.hoisted(() => ({
	authorizeJobAccess: vi.fn(),
	resolveJobCaller: vi.fn(),
	listJobs: vi.fn(),
	findJobDetail: vi.fn(),
}));
vi.mock("@/lib/jobs", () => ({ authorizeJobAccess, resolveJobCaller, listJobs, findJobDetail }));
vi.mock("@/lib/access-guard", () => ({ guardCostRoute: vi.fn() }));

const jobId = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const summary = { id: jobId, status: "running", createdAt: "2026-01-01T00:00:00.000Z" };
const unauthorized = () => ({ ok: false, response: new Response(null, { status: 401 }) });

const callGetJob = () =>
	getJob(new Request(`http://localhost/api/jobs/${jobId}`), {
		params: Promise.resolve({ id: jobId }),
	});

beforeEach(() => {
	vi.clearAllMocks();
	authorizeJobAccess.mockResolvedValue({ ok: true, callerId: "user-1" });
	resolveJobCaller.mockResolvedValue({ ok: true, callerId: "user-1" });
});

test("lists the caller's own jobs", async () => {
	listJobs.mockResolvedValue([summary]);

	const res = await listJobsRoute();

	expect(listJobs).toHaveBeenCalledWith("user-1");
	await expect(res.json()).resolves.toEqual({ jobs: [summary] });
});

test("does not list jobs without a caller", async () => {
	resolveJobCaller.mockResolvedValue(unauthorized());

	expect((await listJobsRoute()).status).toBe(401);
	expect(listJobs).not.toHaveBeenCalled();
});

test("returns a job with its pending steps", async () => {
	findJobDetail.mockResolvedValue({ ...summary, pendingStepIds: [jobId] });

	const res = await callGetJob();

	await expect(res.json()).resolves.toEqual({ ...summary, pendingStepIds: [jobId] });
});

test("never reads a job the caller may not access", async () => {
	authorizeJobAccess.mockResolvedValue(unauthorized());

	expect((await callGetJob()).status).toBe(401);
	expect(findJobDetail).not.toHaveBeenCalled();
});
