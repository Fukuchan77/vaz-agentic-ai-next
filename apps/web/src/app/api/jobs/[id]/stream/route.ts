import { parseRedisUrl } from "@vaz/schemas/infra-env";
import { jobEventKey } from "@vaz/schemas/jobs";
import { type JobEvent, jobEventSchema } from "@vaz/schemas/workflows";
import { jobChannel } from "@vaz/worker/src/publisher";
import { createClient } from "redis";
import { authorizeJobAccess, findJobEvents } from "@/lib/jobs";

/**
 * `GET /api/jobs/:id/stream` — SSE Route Handler streaming a job's `JobEvent`
 * discriminated union to the browser.
 *
 * The worker-side sink (`apps/worker/src/events.ts`) publishes
 * each validated event to a per-job Redis channel via
 * `createJobEventPublisher` (`apps/worker/src/publisher.ts`). This route is
 * the SSE-side counterpart: it opens a dedicated subscriber client, subscribes
 * to that job's channel (`jobChannel`, reused from `publisher.ts` so the
 * naming stays single-sourced across web↔worker), and forwards each message
 * as an SSE `data:` frame after re-validating it as a `JobEvent` and
 * re-serializing it — the worker already validated what it
 * published, but Redis is a trust boundary of its own.
 *
 * One Redis client per open stream (not a shared/pooled client): a
 * subscribed node-redis client is restricted to pub/sub commands, and a
 * dedicated connection lets the browser disconnect (or navigate away) tear
 * down its own subscription independently via the stream's `cancel()`.
 *
 * `force-dynamic`: this is a long-lived, per-request stream, never a
 * statically cacheable response.
 *
 * HISTORY: it subscribes first, then replays the stored events (oldest first),
 * then forwards what arrived meanwhile and the live tail. An event published
 * in between is in one of the two; `jobEventKey` drops the copies. A comment
 * frame every 15 s keeps idle proxies from closing a stream that is waiting for
 * an approval.
 *
 * AUTHORIZATION + VALIDATION: delegated to `@/lib/jobs`'s
 * `authorizeJobAccess`, shared with the approve route (see that route's doc
 * comment for the full 400/401/404/403 policy, including the TOCTOU fix).
 */
export const dynamic = "force-dynamic";

const KEEPALIVE_MS = 15_000;

function resolveRedisUrl(): string {
	return parseRedisUrl(process.env);
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id: jobId } = await params;
	const authz = await authorizeJobAccess(jobId);
	if (!authz.ok) return authz.response;

	const channel = jobChannel(jobId);
	const client = createClient({ url: resolveRedisUrl() });
	const encoder = new TextEncoder();

	let closed = false;
	let keepalive: ReturnType<typeof setInterval> | undefined;
	const cleanup = async () => {
		if (closed) return;
		closed = true;
		clearInterval(keepalive);
		try {
			await client.unsubscribe(channel);
		} catch (error) {
			console.error("Failed to unsubscribe job stream", error);
		}
		try {
			await client.quit();
		} catch (error) {
			console.error("Failed to close job stream redis client", error);
		}
	};

	// Every frame is re-validated and re-serialized (review H5): a
	// Redis message is forwarded only if it parses as a `JobEvent`, and what goes on
	// the wire is `JSON.stringify` of the validated value — never the raw message —
	// so a polluted channel cannot inject SSE fields or extra events. A frame that
	// fails validation is dropped.
	function toJobEvent(message: string): JobEvent | null {
		let parsed: unknown;
		try {
			parsed = JSON.parse(message);
		} catch {
			return null;
		}
		const event = jobEventSchema.safeParse(parsed);
		// A frame for another job on this job's channel is a pollution, not progress.
		return event.success && event.data.jobId === jobId ? event.data : null;
	}

	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			const sent = new Set<string>();
			// A job-level terminal event (`completion`/`error` with no `stepId`)
			// closes the stream, so the Redis subscriber does not live as long as
			// the page and the client sees `done`.
			const send = (event: JobEvent) => {
				const key = jobEventKey(event);
				if (closed || sent.has(key)) return;
				sent.add(key);
				controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
				if ((event.type === "completion" || event.type === "error") && !event.stepId) {
					controller.close();
					void cleanup();
				}
			};
			// Live events wait here until the history has been sent.
			let buffered: JobEvent[] | null = [];

			client.on("error", (error: unknown) => {
				console.error("Job stream redis client error", error);
			});
			try {
				await client.connect();
				await client.subscribe(channel, (message: string) => {
					const event = toJobEvent(message);
					if (event === null) return;
					if (buffered) buffered.push(event);
					else send(event);
				});
			} catch (error) {
				await cleanup();
				controller.error(error);
				return;
			}

			let history: JobEvent[] = [];
			try {
				history = await findJobEvents(jobId);
			} catch (error) {
				// The live tail still works without the history.
				console.error("Failed to read job history", error);
			}
			for (const event of history) send(event);
			for (const event of buffered) send(event);
			buffered = null;
			if (!closed) {
				keepalive = setInterval(() => {
					controller.enqueue(encoder.encode(": ping\n\n"));
				}, KEEPALIVE_MS);
			}
		},
		cancel() {
			return cleanup();
		},
	});

	return new Response(stream, {
		headers: {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-cache, no-transform",
			Connection: "keep-alive",
		},
	});
}
