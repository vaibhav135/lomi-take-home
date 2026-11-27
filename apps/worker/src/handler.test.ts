import { randomUUID } from "node:crypto";
import type { Db } from "@lomi/db";
import {
	ExtractionFailure,
	type Extractor,
	FakeExtractor,
} from "@lomi/extraction";
import {
	createExtractionQueue,
	EXTRACTION_QUEUE,
	type ExtractionQueue,
	enqueueRun,
	redisConnection,
} from "@lomi/jobs";
import { Worker } from "bullmq";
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
import { createProcessor } from "./handler.js";
import {
	invoiceExtractor,
	resetWithFixtures,
	setupDb,
	TEST_REDIS_URL,
	waitForStatus,
} from "./testing/setup.js";

let db: Db;
let sql: postgres.Sql;
let runId: string;
let queue: ExtractionQueue;
let worker: Worker | undefined;
let prefix: string;

beforeAll(async () => {
	({ db, sql } = await setupDb());
});
afterAll(() => sql.end());
beforeEach(async () => {
	runId = await resetWithFixtures(db, sql);
	prefix = `test-${randomUUID()}`;
	// Fast retries so the test does not wait for the real 5s backoff.
	queue = createExtractionQueue(TEST_REDIS_URL, {
		prefix,
		jobOptions: { backoff: { type: "fixed", delay: 10 } },
	});
});
afterEach(async () => {
	await worker?.close();
	await queue.obliterate({ force: true });
	await queue.close();
});

function start(extractor: Extractor) {
	worker = new Worker(EXTRACTION_QUEUE, createProcessor({ db, extractor }), {
		connection: redisConnection(TEST_REDIS_URL),
		prefix,
	});
}

/** Fails `times` times with the given failure, then answers like the invoice extractor. */
function flaky(times: number, failure: () => Error): Extractor {
	const good = invoiceExtractor();
	let calls = 0;
	return new FakeExtractor((input) => {
		calls++;
		if (calls <= times) throw failure();
		return good.extract(input).then((r) => r.output);
	});
}

describe("job handler", () => {
	it("extracts a run end to end through BullMQ", async () => {
		start(invoiceExtractor());
		await enqueueRun(queue, runId);
		const run = await waitForStatus(sql, runId, ["extracted", "failed"]);
		expect(run).toMatchObject({ status: "extracted", attempts_made: 1 });
	});

	it("fails a run at once on a permanent error, with the reason visible", async () => {
		start(
			flaky(
				99,
				() =>
					new ExtractionFailure(
						"LLM API 400: credit balance is too low",
						false,
					),
			),
		);
		await enqueueRun(queue, runId);
		const run = await waitForStatus(sql, runId, ["extracted", "failed"]);
		expect(run).toMatchObject({ status: "failed", attempts_made: 1 });
		expect(run.error).toContain("credit balance is too low");
	});

	it("retries a retryable error and then succeeds", async () => {
		start(
			flaky(1, () => new ExtractionFailure("LLM API 429: rate limited", true)),
		);
		await enqueueRun(queue, runId);
		const run = await waitForStatus(sql, runId, ["extracted", "failed"]);
		expect(run).toMatchObject({
			status: "extracted",
			attempts_made: 2,
			error: null,
		});
	});

	it("fails visibly after the last retry", async () => {
		start(
			flaky(99, () => new ExtractionFailure("LLM API 529: overloaded", true)),
		);
		await enqueueRun(queue, runId);
		const run = await waitForStatus(sql, runId, ["extracted", "failed"]);
		expect(run).toMatchObject({ status: "failed", attempts_made: 3 });
		expect(run.error).toContain("overloaded");
	});
});
