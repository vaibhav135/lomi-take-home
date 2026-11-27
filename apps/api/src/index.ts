import { createDb } from "@lomi/db";
import { createExtractionQueue, enqueueRun } from "@lomi/jobs";
import { buildApp } from "./app.js";

const env = (name: string, fallback?: string) => {
	const value = process.env[name] ?? fallback;
	if (value === undefined) throw new Error(`${name} is required`);
	return value;
};

const { db, sql } = createDb(env("DATABASE_URL"));
const queue = createExtractionQueue(env("REDIS_URL"));

/**
 * BullMQ's connection waits indefinitely while Redis is unreachable, which would hang uploads.
 * Give up after 2s: the run is already committed as queued, so the reconciler enqueues it later,
 * and a late add that does land is a no-op (jobId = runId).
 */
const ENQUEUE_TIMEOUT_MS = 2_000;
const enqueue = (runId: string) =>
	Promise.race([
		enqueueRun(queue, runId),
		new Promise<never>((_, reject) =>
			setTimeout(
				() =>
					reject(new Error(`enqueue timed out after ${ENQUEUE_TIMEOUT_MS}ms`)),
				ENQUEUE_TIMEOUT_MS,
			).unref(),
		),
	]);

/** Same timeout idea as enqueue: a down Redis must not hang the health endpoint. */
const queueCounts = async () => {
	const counts = await Promise.race([
		queue.getJobCounts("waiting", "active", "delayed", "failed"),
		new Promise<never>((_, reject) =>
			setTimeout(
				() => reject(new Error("redis did not answer within 2s")),
				2_000,
			).unref(),
		),
	]);
	return {
		waiting: counts.waiting ?? 0,
		active: counts.active ?? 0,
		delayed: counts.delayed ?? 0,
		failed: counts.failed ?? 0,
	};
};

const app = await buildApp({ db, enqueue, queueCounts, log: true });
await app.listen({
	host: env("HOST", "0.0.0.0"),
	port: Number(env("PORT", "3000")),
});

async function shutdown(signal: string) {
	app.log.info({ signal }, "shutting down");
	await app.close();
	await queue.close();
	await sql.end();
	process.exit(0);
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
