import type { JobStatus } from "@vaz/schemas/jobs";

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
	pending: "待機中",
	running: "実行中",
	suspended: "承認待ち",
	completed: "完了",
	failed: "失敗",
};
