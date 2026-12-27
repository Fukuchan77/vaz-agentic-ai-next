"use client";

import { jobEventKey } from "@vaz/schemas/jobs";
import { type JobEvent, jobEventSchema } from "@vaz/schemas/workflows";
import { parseJsonEventStream } from "ai";
import { useEffect, useState } from "react";

export type JobStreamStatus = "connecting" | "open" | "reconnecting" | "closed" | "error";

export interface UseJobStreamResult {
	events: JobEvent[];
	latestEvent: JobEvent | null;
	status: JobStreamStatus;
	error: Error | null;
}

export interface UseJobStreamOptions {
	/** Consecutive failed connections before giving up. */
	maxRetries?: number;
	/** First retry delay; doubles each time up to 10 s. */
	retryDelayMs?: number;
}

const DEFAULT_MAX_RETRIES = 10;
const DEFAULT_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 10_000;
/** A connection that lasted this long resets the retry count (an idle proxy cut). */
const STABLE_CONNECTION_MS = 30_000;
/** Statuses a retry cannot change. 404 is retried: a new job has no row yet. */
const FATAL_STATUSES = new Set([400, 401, 403]);

class FatalStreamError extends Error {}

function isJobTerminal(event: JobEvent): boolean {
	return (event.type === "completion" || event.type === "error") && !event.stepId;
}

/**
 * `useJobStream(jobId)` — client hook consuming `GET /api/jobs/:id/stream`
 * and accumulating the typed `JobEvent` discriminated union.
 *
 * Every connection replays the stored history, so events are merged by
 * `jobEventKey`. A connection that ends before the job-level terminal event is
 * reopened with backoff.
 *
 * Reuses the AI SDK's `parseJsonEventStream` to parse the SSE frames against
 * `jobEventSchema`. `fetch` is used rather than `EventSource`, which does not
 * expose the `ReadableStream` the parser needs.
 *
 * A frame that fails `jobEventSchema` is dropped and logged, not surfaced via
 * `error`: one malformed frame must not tear down the subscription.
 */
export function useJobStream(
	jobId: string | null | undefined,
	{
		maxRetries = DEFAULT_MAX_RETRIES,
		retryDelayMs = DEFAULT_RETRY_DELAY_MS,
	}: UseJobStreamOptions = {},
): UseJobStreamResult {
	const [events, setEvents] = useState<JobEvent[]>([]);
	const [status, setStatus] = useState<JobStreamStatus>(jobId ? "connecting" : "closed");
	const [error, setError] = useState<Error | null>(null);

	useEffect(() => {
		setEvents([]);
		setError(null);
		if (!jobId) {
			setStatus("closed");
			return;
		}
		setStatus("connecting");

		const controller = new AbortController();
		const seen = new Set<string>();
		let timer: ReturnType<typeof setTimeout> | undefined;
		let failures = 0;

		/** Read one connection; `true` once the job-level terminal event arrived. */
		async function connect(): Promise<boolean> {
			const response = await fetch(`/api/jobs/${jobId}/stream`, { signal: controller.signal });
			if (!response.ok || !response.body) {
				const message = `Job stream request failed with status ${response.status}`;
				if (FATAL_STATUSES.has(response.status)) throw new FatalStreamError(message);
				throw new Error(message);
			}
			setStatus("open");

			const reader = parseJsonEventStream({
				stream: response.body,
				schema: jobEventSchema,
			}).getReader();

			let terminal = false;
			while (true) {
				const { done, value } = await reader.read();
				if (controller.signal.aborted) return true;
				if (done) return terminal;
				if (!value.success) {
					console.error("Dropped malformed job event frame", value.error);
					continue;
				}
				const event = value.value;
				terminal ||= isJobTerminal(event);
				const key = jobEventKey(event);
				if (seen.has(key)) continue;
				seen.add(key);
				failures = 0;
				setEvents((prev) => [...prev, event]);
			}
		}

		async function run() {
			const startedAt = Date.now();
			let cause: Error;
			try {
				if (await connect()) {
					if (!controller.signal.aborted) setStatus("closed");
					return;
				}
				cause = new Error("Job stream ended before the job finished");
			} catch (caught) {
				cause = caught instanceof Error ? caught : new Error(String(caught));
			}
			if (controller.signal.aborted) return;
			if (Date.now() - startedAt >= STABLE_CONNECTION_MS) failures = 0;
			if (cause instanceof FatalStreamError || failures >= maxRetries) {
				setStatus("error");
				setError(cause);
				return;
			}
			const delay = Math.min(retryDelayMs * 2 ** failures, MAX_RETRY_DELAY_MS);
			failures += 1;
			setStatus("reconnecting");
			timer = setTimeout(run, delay);
		}

		void run();

		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [jobId, maxRetries, retryDelayMs]);

	return {
		events,
		latestEvent: events.at(-1) ?? null,
		status,
		error,
	};
}
