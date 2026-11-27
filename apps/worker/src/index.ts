import { createDb } from "@lomi/db";
import { AnthropicExtractor } from "@lomi/extraction";
import {
	createExtractionQueue,
	EXTRACTION_QUEUE,
	redisConnection,
} from "@lomi/jobs";
import { Worker } from "bullmq";
import { createProcessor } from "./handler.js";
import { reconcile } from "./reconciler.js";

const env = (name: string, fallback?: string) => {
	const value = process.env[name] ?? fallback;
	if (value === undefined) throw new Error(`${name} is required`);
	return value;
};
const DATABASE_URL = env("DATABASE_URL");
const REDIS_URL = env("REDIS_URL");
const CONCURRENCY = Number(env("WORKER_CONCURRENCY", "5"));
const RECONCILE_EVERY_MS = Number(env("RECONCILE_INTERVAL_MS", "30000"));

const log = (msg: string, extra: Record<string, unknown> = {}) =>
	console.log(JSON.stringify({ at: new Date().toISOString(), msg, ...extra }));

const { db, sql } = createDb(DATABASE_URL);
const queue = createExtractionQueue(REDIS_URL);
const extractor = new AnthropicExtractor({ model: process.env.LLM_MODEL });

const worker = new Worker(
	EXTRACTION_QUEUE,
	createProcessor({ db, extractor }),
	{
		connection: redisConnection(REDIS_URL),
		concurrency: CONCURRENCY,
	},
);
worker.on("completed", (job, result) =>
	log("job completed", { runId: job.data.runId, ...result }),
);
worker.on("failed", (job, error) =>
	log("job attempt failed", {
		runId: job?.data.runId,
		attempt: job?.attemptsMade,
		error: error.message,
	}),
);
worker.on("error", (error) => log("worker error", { error: error.message }));

// Reconcile at startup (covers restarts and FLUSHALL) and on an interval (covers a flush with no restart).
let reconciling = false;
async function runReconcile() {
	if (reconciling) return; // never overlap two passes
	reconciling = true;
	try {
		const result = await reconcile(db, queue);
		if (result.requeued || result.failed) log("reconciled", result);
	} catch (error) {
		log("reconcile failed", {
			error: error instanceof Error ? error.message : String(error),
		});
	} finally {
		reconciling = false;
	}
}
await runReconcile();
const timer = setInterval(runReconcile, RECONCILE_EVERY_MS);
log("worker started", { model: extractor.model, concurrency: CONCURRENCY });

async function shutdown(signal: string) {
	log("shutting down", { signal });
	clearInterval(timer);
	await worker.close(); // lets in-flight jobs finish; if we are killed first, stall detection + reconcile recover them
	await queue.close();
	await sql.end();
	process.exit(0);
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
