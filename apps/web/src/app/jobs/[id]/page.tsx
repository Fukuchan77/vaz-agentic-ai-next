import { notFound } from "next/navigation";
import { z } from "zod";
import { JobDetail } from "@/features/jobs/JobDetail";

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	// The id goes into fetch URLs, so only a UUID is accepted.
	if (!z.uuid().safeParse(id).success) notFound();
	return <JobDetail key={id} jobId={id} />;
}
