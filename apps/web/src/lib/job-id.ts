import { createHash } from "node:crypto";
import type { SupervisorPlan } from "@vaz/schemas/workflows";

/**
 * `jobId` for a submission that carries an `Idempotency-Key`: a name-based UUID
 * (RFC 9562 version 8) over the caller, the key and the validated plan. Only a
 * retry of the same request by the same caller gets the same id.
 */
export function deriveJobId(userId: string | null, key: string, plan: SupervisorPlan): string {
	const bytes = createHash("sha256")
		.update(JSON.stringify([userId, key.toLowerCase(), plan]))
		.digest()
		.subarray(0, 16);
	bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x80, 6);
	bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
