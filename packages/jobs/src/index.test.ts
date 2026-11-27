import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
	createExtractionQueue,
	EXTRACTION_JOB_OPTIONS,
	enqueueRun,
	redisConnection,
} from "./index.js";

const REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15";
const queue = createExtractionQueue(REDIS_URL, {
	prefix: `test-${randomUUID()}`,
});
afterAll(async () => {
	await queue.obliterate({ force: true });
	await queue.close();
});

describe("redisConnection", () => {
	it("parses host, port, db and credentials, with the setting BullMQ workers require", () => {
		expect(
			redisConnection("redis://user:secret@redis.internal:6380/3"),
		).toEqual({
			host: "redis.internal",
			port: 6380,
			db: 3,
			username: "user",
			password: "secret",
			maxRetriesPerRequest: null,
		});
		expect(redisConnection("redis://localhost")).toMatchObject({
			host: "localhost",
			port: 6379,
			db: 0,
		});
	});
});

describe("enqueueRun", () => {
	it("uses the run id as the job id, with the shared retry options", async () => {
		const runId = randomUUID();
		await enqueueRun(queue, runId);
		const job = await queue.getJob(runId);
		expect(job?.data).toEqual({ runId });
		expect(job?.opts.attempts).toBe(EXTRACTION_JOB_OPTIONS.attempts);
	});

	it("is idempotent: enqueueing the same run twice gives one job", async () => {
		const runId = randomUUID();
		await enqueueRun(queue, runId);
		await enqueueRun(queue, runId);
		const waiting = await queue.getJobs(["waiting"]);
		expect(waiting.filter((j) => j.id === runId)).toHaveLength(1);
	});
});
