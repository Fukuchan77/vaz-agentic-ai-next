"use client";

import type { JobEvent } from "@vaz/schemas/workflows";
import { useState } from "react";
import { ApprovalCard } from "@/components/agent-ui/ApprovalCard";

export interface ApprovalPanelProps {
	jobId: string;
	events: JobEvent[];
	/** Steps the server reports as waiting for a decision (`GET /api/jobs/:id`). */
	pendingStepIds: string[];
}

type ErrorEvent = JobEvent & { type: "error" };

/** Approval-denial reasons the worker's `ApprovalDeniedError` may surface as
 * the `error` event's structured `code` (`apps/worker/src/main.ts`'s
 * `ApprovalDeniedReason`) — read the typed field rather than parsing the
 * human-readable `message` string. */
const APPROVAL_DENIAL_REASONS = new Set(["rejected", "expired", "misconfigured"]);

/** The latest step error, else the latest job-level one (which carries no detail). */
function findLatestError(events: JobEvent[]): ErrorEvent | null {
	const errors = events.filter((event): event is ErrorEvent => event.type === "error");
	return errors.filter((event) => event.stepId).at(-1) ?? errors.at(-1) ?? null;
}

/** Reads an approval-denial reason off the error event's structured `code` + `stepId`. */
function parseDenial(error: ErrorEvent): { stepId: string; reason: string } | null {
	if (!error.stepId || !error.code || !APPROVAL_DENIAL_REASONS.has(error.code)) return null;
	return { stepId: error.stepId, reason: error.code };
}

/**
 * The decision form for one pending step. Keyed by `step.stepId` from the
 * parent so a *new* pending step remounts this component fresh — the
 * idiomatic React reset-on-identity-change, in place of a `useEffect` that
 * would otherwise reset local state without ever reading `step` in its body.
 */
function ApprovalDecisionForm({
	jobId,
	stepId,
	kind,
}: {
	jobId: string;
	stepId: string;
	kind: string | undefined;
}) {
	const [argsText, setArgsText] = useState("");
	const [argsError, setArgsError] = useState<string | null>(null);
	const [submitting, setSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);
	const [decided, setDecided] = useState(false);

	async function submitDecision(decision: "approve" | "reject") {
		let args: unknown;
		if (decision === "approve" && argsText.trim() !== "") {
			try {
				args = JSON.parse(argsText);
			} catch {
				setArgsError("引数は有効な JSON で入力してください");
				return;
			}
		}
		setArgsError(null);
		setSubmitting(true);
		setSubmitError(null);
		try {
			const response = await fetch(`/api/jobs/${jobId}/approve`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					toolCallId: stepId,
					decision,
					...(args !== undefined ? { args } : {}),
				}),
			});
			if (!response.ok) {
				throw new Error(`Approval request failed with status ${response.status}`);
			}
			setDecided(true);
		} catch (caught) {
			setSubmitError(caught instanceof Error ? caught.message : String(caught));
		} finally {
			setSubmitting(false);
		}
	}

	// Surface inline errors (args validation and submit errors) below the card
	const inlineError = argsError ?? submitError;
	const inlineErrorPrefix = argsError ? "" : submitError ? "送信エラー: " : "";

	return (
		<>
			<ApprovalCard
				toolName={`${kind ?? "不明な"} ステップ (${stepId}) が承認待ちです。`}
				editableArguments={argsText}
				onEditableArgumentsChange={(value) => {
					setArgsText(value);
					setArgsError(null);
				}}
				pending={submitting || decided}
				labels={{ approve: "承認", deny: "拒否" }}
				onApprove={() => submitDecision("approve")}
				onDeny={() => submitDecision("reject")}
			/>
			{inlineError && (
				<p>
					{inlineErrorPrefix}
					{inlineError}
				</p>
			)}
			{decided && !submitError && <p>決定を送信しました。結果を待っています…</p>}
		</>
	);
}

export function ApprovalPanel({ jobId, events, pendingStepIds }: ApprovalPanelProps) {
	// The supervisor runs one step at a time, so at most one is pending.
	const pendingStepId = pendingStepIds[0];
	const stepStart = events.find(
		(event) => event.type === "step-start" && event.stepId === pendingStepId,
	);
	const latestError = findLatestError(events);
	const denial = latestError ? parseDenial(latestError) : null;

	return (
		<div>
			<h2 className="mb-2 font-semibold">承認</h2>
			{pendingStepId ? (
				<ApprovalDecisionForm
					key={pendingStepId}
					jobId={jobId}
					stepId={pendingStepId}
					kind={stepStart?.type === "step-start" ? stepStart.kind : undefined}
				/>
			) : denial ? (
				<ApprovalCard
					toolName="承認が完了しませんでした"
					denialText={`ステップ ${denial.stepId}: ${denial.reason}`}
					onApprove={() => {}}
					onDeny={() => {}}
				/>
			) : latestError ? (
				<ApprovalCard
					toolName="エラー"
					errorText={latestError.message}
					onApprove={() => {}}
					onDeny={() => {}}
				/>
			) : (
				<p>承認待ちのステップはありません。</p>
			)}
		</div>
	);
}
