import { type Db, extractionRuns } from "@lomi/db";
import { type ExtractionQueue, enqueueRun } from "@lomi/jobs";
import { and, eq, inArray } from "drizzle-orm";
import { markRunFailed } from "./process-run.js";

export type ReconcileResult = { requeued: number; failed: number };

/**
 * Postgres is the source of truth; make Redis agree with it. For every queued/extracting run:
 * - job missing (FLUSHALL, failed enqueue) → back to queued and re-enqueued
 * - job finished in Redis while Postgres is still active (e.g. stalled out) → run marked failed (retryable by the user)
 * - otherwise BullMQ is handling it → leave it
 */
export async function reconcile(
	db: Db,
	queue: ExtractionQueue,
): Promise<ReconcileResult> {
	const active = await db
		.select({ id: extractionRuns.id, status: extractionRuns.status })
		.from(extractionRuns)
		.where(inArray(extractionRuns.status, ["queued", "extracting"]));

	const result: ReconcileResult = { requeued: 0, failed: 0 };
	for (const run of active) {
		const job = await queue.getJob(run.id);
		const state = job ? await job.getState() : "unknown";

		if (state === "unknown") {
			await db
				.update(extractionRuns)
				.set({ status: "queued" })
				.where(
					and(
						eq(extractionRuns.id, run.id),
						eq(extractionRuns.status, "extracting"),
					),
				);
			await enqueueRun(queue, run.id); // jobId = runId: safe even if another reconciler raced us
			result.requeued++;
		} else if (state === "completed" || state === "failed") {
			await markRunFailed(
				db,
				run.id,
				`extraction stopped unexpectedly (job ${state} in queue); retry to run it again`,
			);
			result.failed++;
		}
	}
	return result;
}
