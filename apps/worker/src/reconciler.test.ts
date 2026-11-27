import { randomUUID } from "node:crypto";
import type { Db } from "@lomi/db";
import {
	createExtractionQueue,
	EXTRACTION_QUEUE,
	type ExtractionQueue,
	enqueueRun,
	redisConnection,
} from "@lomi/jobs";
import { UnrecoverableError, Worker } from "bullmq";
import type postgres from "postgres";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
} from "vitest";
import { reconcile } from "./reconciler.js";
import {
	resetWithFixtures,
	runRow,
	setupDb,
	TEST_REDIS_URL,
} from "./testing/setup.js";

let db: Db;
let sql: postgres.Sql;
let runId: string;
let queue: ExtractionQueue;
let prefix: string;

beforeAll(async () => {
	({ db, sql } = await setupDb());
});
afterAll(() => sql.end());
beforeEach(async () => {
	runId = await resetWithFixtures(db, sql); // 3 queued runs, nothing in Redis: exactly the state after seeding
	prefix = `test-${randomUUID()}`;
	queue = createExtractionQueue(TEST_REDIS_URL, { prefix });
});
afterEach(async () => {
	await queue.obliterate({ force: true });
	await queue.close();
});

const jobIds = async () =>
	(
		await queue.getJobs(["waiting", "active", "delayed", "failed", "completed"])
	).map((j) => j.id);

describe("reconcile", () => {
	it("enqueues queued runs that Redis does not know about (seed, failed enqueue)", async () => {
		expect(await reconcile(db, queue)).toEqual({ requeued: 3, failed: 0 });
		expect(await jobIds()).toContain(runId);
	});

	it("is idempotent: a second pass changes nothing", async () => {
		await reconcile(db, queue);
		expect(await reconcile(db, queue)).toEqual({ requeued: 0, failed: 0 });
		expect((await jobIds()).filter((id) => id === runId)).toHaveLength(1);
	});

	it("recovers a run that was mid-extraction when Redis was flushed", async () => {
		await sql`update extraction_runs set status = 'extracting' where id = ${runId}`;
		// Redis is empty for this prefix: the same state FLUSHALL leaves behind.
		await reconcile(db, queue);
		expect((await runRow(sql, runId)).status).toBe("queued");
		expect(await jobIds()).toContain(runId);
	});

	it("marks a run failed when its job died in Redis without updating Postgres (e.g. stalled out)", async () => {
		await sql`update extraction_runs set status = 'extracting' where id = ${runId}`;
		await enqueueRun(queue, runId);
		// A processor that dies without touching Postgres, like a worker that crashed repeatedly.
		const worker = new Worker(
			EXTRACTION_QUEUE,
			async () => {
				throw new UnrecoverableError("simulated stall");
			},
			{ connection: redisConnection(TEST_REDIS_URL), prefix },
		);
		await new Promise<void>((resolve) => worker.on("failed", () => resolve()));
		await worker.close();

		const result = await reconcile(db, queue);
		expect(result.failed).toBe(1);
		const run = await runRow(sql, runId);
		expect(run.status).toBe("failed");
		expect(run.error).toMatch(/retry/i);
	});

	it("leaves runs alone while BullMQ still has them", async () => {
		await reconcile(db, queue); // all three now waiting in Redis
		await reconcile(db, queue);
		expect((await runRow(sql, runId)).status).toBe("queued");
	});
});
