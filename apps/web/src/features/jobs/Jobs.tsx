"use client";

import { type JobSummary, jobListSchema } from "@vaz/schemas/jobs";
import { MAX_GOAL_CHARS, MAX_INSTRUCTIONS_CHARS, MAX_QUERY_CHARS } from "@vaz/schemas/workflows";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { JOB_STATUS_LABELS } from "./status";

/** An optional research step, then the document step that consumes its citations. */
function buildPlan(goal: string, query: string, instructions: string) {
	const research = query.trim()
		? [{ stepId: crypto.randomUUID(), task: { kind: "rag-research", query: query.trim() } }]
		: [];
	return {
		goal,
		steps: [
			...research,
			{ stepId: crypto.randomUUID(), task: { kind: "document-generation", instructions } },
		],
	};
}

function SubmitJobForm() {
	const router = useRouter();
	const [goal, setGoal] = useState("");
	const [query, setQuery] = useState("");
	const [instructions, setInstructions] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function submit(event: FormEvent) {
		event.preventDefault();
		setSubmitting(true);
		setError(null);
		try {
			const response = await fetch("/api/jobs", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(buildPlan(goal.trim(), query, instructions.trim())),
			});
			if (!response.ok) throw new Error(`投入に失敗しました (status ${response.status})`);
			const { jobId } = (await response.json()) as { jobId: string };
			router.push(`/jobs/${jobId}`);
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : String(caught));
			setSubmitting(false);
		}
	}

	return (
		<form className="flex flex-col gap-3" onSubmit={submit}>
			<div className="flex flex-col gap-1 text-sm">
				<label htmlFor="job-goal">目的</label>
				<Input
					id="job-goal"
					required
					maxLength={MAX_GOAL_CHARS}
					value={goal}
					onChange={(e) => setGoal(e.target.value)}
				/>
			</div>
			<div className="flex flex-col gap-1 text-sm">
				<label htmlFor="job-query">調査クエリ(任意)</label>
				<Input
					id="job-query"
					maxLength={MAX_QUERY_CHARS}
					value={query}
					onChange={(e) => setQuery(e.target.value)}
				/>
			</div>
			<div className="flex flex-col gap-1 text-sm">
				<label htmlFor="job-instructions">文書作成の指示</label>
				<Textarea
					id="job-instructions"
					required
					maxLength={MAX_INSTRUCTIONS_CHARS}
					value={instructions}
					onChange={(e) => setInstructions(e.target.value)}
				/>
			</div>
			<Button className="self-start" type="submit" disabled={submitting}>
				ジョブを投入
			</Button>
			{error && <p role="alert">{error}</p>}
		</form>
	);
}

function JobList() {
	const [jobs, setJobs] = useState<JobSummary[] | null>(null);
	const [problem, setProblem] = useState<"signin" | "failed" | null>(null);

	useEffect(() => {
		const controller = new AbortController();
		async function load() {
			try {
				const response = await fetch("/api/jobs", { signal: controller.signal });
				if (response.status === 401) return setProblem("signin");
				if (!response.ok) return setProblem("failed");
				setJobs(jobListSchema.parse(await response.json()).jobs);
			} catch {
				if (!controller.signal.aborted) setProblem("failed");
			}
		}
		void load();
		return () => controller.abort();
	}, []);

	if (problem === "signin") {
		return (
			<p>
				<a className="underline" href="/api/auth/signin">
					サインイン
				</a>
				するとジョブを利用できます。
			</p>
		);
	}
	if (problem === "failed") return <p role="alert">ジョブの一覧を読み込めません。</p>;
	if (jobs === null) return <p>読み込んでいます…</p>;
	if (jobs.length === 0) return <p>ジョブはまだありません。</p>;
	return (
		<ul className="flex flex-col gap-2">
			{jobs.map((job) => (
				<li key={job.id} className="flex items-center gap-2 text-sm">
					<Badge>{JOB_STATUS_LABELS[job.status]}</Badge>
					<Link className="underline" href={`/jobs/${job.id}`}>
						{job.id}
					</Link>
					<time dateTime={job.createdAt}>{new Date(job.createdAt).toLocaleString("ja-JP")}</time>
				</li>
			))}
		</ul>
	);
}

export function Jobs() {
	return (
		<div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-6">
			<Link className="text-sm underline" href="/">
				チャットへ
			</Link>
			<h1 className="text-xl font-semibold">ジョブ</h1>
			<SubmitJobForm />
			<h2 className="font-semibold">一覧</h2>
			<JobList />
		</div>
	);
}
