import { extractionRuns } from "@lomi/db";
import { classifyError } from "@lomi/extraction";
import type { ExtractionJobData } from "@lomi/jobs";
import { type Job, UnrecoverableError } from "bullmq";
import { and, eq } from "drizzle-orm";
import {
	markRunFailed,
	type ProcessOutcome,
	processRun,
	type WorkerDeps,
} from "./process-run.js";

/** BullMQ processor: delegates to processRun and turns failures into retries or a visible `failed` run. */
export function createProcessor(
	deps: WorkerDeps,
): (job: Job<ExtractionJobData>) => Promise<ProcessOutcome> {
	return async (job) => {
		const { runId } = job.data;
		const attempt = job.attemptsMade + 1; // attemptsMade counts finished attempts before this one
		try {
			return await processRun(deps, runId, attempt);
		} catch (error) {
			const failure = classifyError(error);
			const lastAttempt = attempt >= (job.opts.attempts ?? 1);
			if (!failure.retryable || lastAttempt) {
				// Postgres first, then tell BullMQ: if we crash in between, the reconciler still finds a finished job.
				await markRunFailed(deps.db, runId, failure.message);
				throw failure.retryable
					? failure
					: new UnrecoverableError(failure.message);
			}
			// Will retry: keep the last error visible beside "attempt n/3".
			await deps.db
				.update(extractionRuns)
				.set({ error: failure.message })
				.where(
					and(
						eq(extractionRuns.id, runId),
						eq(extractionRuns.status, "extracting"),
					),
				);
			throw failure;
		}
	};
}
