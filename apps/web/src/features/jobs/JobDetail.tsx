"use client";

import { type JobDetail as JobDetailData, jobDetailSchema } from "@vaz/schemas/jobs";
import type { JobEvent } from "@vaz/schemas/workflows";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { ApprovalPanel } from "./ApprovalPanel";
import { JOB_STATUS_LABELS } from "./status";
import { useJobStream } from "./useJobStream";

/** A suspended job emits no event, so status and pending steps are polled. */
const POLL_MS = 3_000;

function useJobDetail(jobId: string, pollMs: number) {
	const [job, setJob] = useState<JobDetailData | null>(null);
	const [problem, setProblem] = useState<string | null>(null);

	useEffect(() => {
		const controller = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;

		async function poll() {
			let done = false;
			try {
				const response = await fetch(`/api/jobs/${jobId}`, { signal: controller.signal });
				if (response.status === 404) {
					setProblem("ジョブの開始を待っています…");
				} else if (!response.ok) {
					setProblem(`ジョブを読み込めません (status ${response.status})`);
					done = response.status < 500;
				} else {
					const next = jobDetailSchema.parse(await response.json());
					setJob(next);
					setProblem(null);
					done = next.status === "completed" || next.status === "failed";
				}
			} catch {
				if (controller.signal.aborted) return;
				setProblem("ジョブを読み込めません");
			}
			if (!done && !controller.signal.aborted) timer = setTimeout(poll, pollMs);
		}

		void poll();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [jobId, pollMs]);

	return { job, problem };
}

function describeEvent(event: JobEvent): string | null {
	switch (event.type) {
		case "step-start":
			return `${event.kind} を開始`;
		case "tool-call":
			return `ツール ${event.toolName} を呼び出し`;
		case "completion":
			return event.stepId ? "ステップ完了" : "ジョブ完了";
		case "error":
			return `エラー: ${event.message}`;
		default:
			return null;
	}
}

/** The text a finished step produced, if any. */
function stepOutput(event: JobEvent): string | null {
	if (event.type !== "completion" || !event.result) return null;
	if (event.result.kind === "rag-research") return event.result.findings;
	if (event.result.kind === "document-generation") return event.result.document.content;
	return null;
}

export function JobDetail({ jobId, pollMs = POLL_MS }: { jobId: string; pollMs?: number }) {
	const { job, problem } = useJobDetail(jobId, pollMs);
	const { events, status: streamStatus } = useJobStream(jobId);

	return (
		<div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-6">
			<Link className="text-sm underline" href="/jobs">
				ジョブ一覧へ
			</Link>
			<h1 className="text-xl font-semibold">ジョブ {jobId}</h1>
			<div className="flex items-center gap-2" aria-live="polite">
				{job && <Badge>{JOB_STATUS_LABELS[job.status]}</Badge>}
				{problem && <p className="text-sm text-muted-foreground">{problem}</p>}
				{streamStatus === "reconnecting" && (
					<p className="text-sm text-muted-foreground">進捗に再接続しています…</p>
				)}
				{streamStatus === "error" && <p className="text-sm">進捗を受信できません。</p>}
			</div>

			<h2 className="font-semibold">進捗</h2>
			<ol className="flex flex-col gap-2">
				{events.map((event) => {
					const label = describeEvent(event);
					if (label === null) return null;
					const output = stepOutput(event);
					return (
						<li key={`${event.type}:${"stepId" in event ? event.stepId : ""}:${event.ts}`}>
							<p className="text-sm">{label}</p>
							{output !== null && (
								<pre className="overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-xs">
									{output}
								</pre>
							)}
						</li>
					);
				})}
			</ol>

			<ApprovalPanel jobId={jobId} events={events} pendingStepIds={job?.pendingStepIds ?? []} />
		</div>
	);
}
