import { type JobsOptions, Queue, type RedisOptions } from "bullmq";

export const EXTRACTION_QUEUE = "extraction";
export type ExtractionJobData = { runId: string };

/** Retries live here (BullMQ owns them): 3 attempts, exponential backoff from 5s. */
export const EXTRACTION_JOB_OPTIONS = {
	attempts: 3,
	backoff: { type: "exponential", delay: 5_000 },
	// Postgres holds the outcome, so Redis only needs failed jobs briefly (for debugging and the reconciler).
	removeOnComplete: true,
	removeOnFail: { age: 24 * 3600 },
} satisfies JobsOptions;

export type ExtractionQueue = Queue<ExtractionJobData>;

/** redis://[user:pass@]host:port[/db] → BullMQ connection options. */
export function redisConnection(url: string): RedisOptions {
	const u = new URL(url);
	return {
		host: u.hostname,
		port: Number(u.port || 6379),
		db: Number(u.pathname.slice(1) || 0),
		...(u.username && { username: decodeURIComponent(u.username) }),
		...(u.password && { password: decodeURIComponent(u.password) }),
		// Required by BullMQ workers: a blocked command must wait for Redis to come back, not error out.
		maxRetriesPerRequest: null,
	};
}

export function createExtractionQueue(
	redisUrl: string,
	options: { prefix?: string; jobOptions?: Partial<JobsOptions> } = {},
): ExtractionQueue {
	return new Queue<ExtractionJobData>(EXTRACTION_QUEUE, {
		connection: redisConnection(redisUrl),
		...(options.prefix && { prefix: options.prefix }),
		defaultJobOptions: { ...EXTRACTION_JOB_OPTIONS, ...options.jobOptions },
	});
}

/** Idempotent: jobId = runId, so enqueueing a run that is already queued is a no-op. */
export async function enqueueRun(
	queue: ExtractionQueue,
	runId: string,
): Promise<void> {
	await queue.add("extract", { runId }, { jobId: runId });
}
