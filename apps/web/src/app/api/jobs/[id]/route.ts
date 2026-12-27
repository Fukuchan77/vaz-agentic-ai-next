import { authorizeJobAccess, findJobDetail } from "@/lib/jobs";

/** `GET /api/jobs/:id` — status and the steps waiting for approval. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id: jobId } = await params;
	try {
		const authz = await authorizeJobAccess(jobId);
		if (!authz.ok) return authz.response;
		const job = await findJobDetail(jobId);
		if (!job) return Response.json({ error: "Job not found" }, { status: 404 });
		return Response.json(job);
	} catch (error) {
		console.error("Failed to read job", error);
		return Response.json({ error: "Service unavailable" }, { status: 500 });
	}
}
