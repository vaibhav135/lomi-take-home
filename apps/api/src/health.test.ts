import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
	createContext,
	reset,
	runOf,
	type TestContext,
} from "./testing/helpers.js";

let ctx: TestContext;
beforeAll(async () => {
	ctx = await createContext();
});
afterAll(async () => {
	await ctx.app.close();
	await ctx.sql.end();
});
beforeEach(() => reset(ctx)); // 3 seeded documents, each with a queued run

const get = () => ctx.app.inject({ method: "GET", url: "/health/queue" });

describe("GET /health/queue", () => {
	it("reports Postgres run counts, the oldest queued age and recent throughput", async () => {
		await ctx.sql`update extraction_runs set created_at = now() - interval '90 seconds' where document_id = 'doc-lease-001'`;
		const done = await runOf(ctx.sql, "doc-report-001");
		await ctx.sql`
			update extraction_runs set status = 'extracted', finished_at = now(), input_tokens = 2000, output_tokens = 300
			where id = ${done.id}`;

		const res = await get();
		expect(res.statusCode).toBe(200);
		const { postgres } = res.json();
		expect(postgres).toMatchObject({
			runs: { queued: 2, extracting: 0, extracted: 1, failed: 0, cancelled: 0 },
			extractedLastHour: 1,
			tokensLast24h: { input: 2000, output: 300 },
		});
		expect(postgres.oldestQueuedAgeSeconds).toBeGreaterThanOrEqual(90);
	});

	it("has no oldest age when nothing is queued", async () => {
		await ctx.sql`update extraction_runs set status = 'cancelled'`;
		expect((await get()).json().postgres.oldestQueuedAgeSeconds).toBeNull();
	});

	it("includes BullMQ's own counts to compare with Postgres", async () => {
		ctx.queueCounts = async () => ({
			waiting: 2,
			active: 1,
			delayed: 0,
			failed: 0,
		});
		expect((await get()).json().redis).toEqual({
			available: true,
			waiting: 2,
			active: 1,
			delayed: 0,
			failed: 0,
		});
	});

	it("still answers when Redis is down, saying so", async () => {
		ctx.queueCounts = async () => {
			throw new Error("connect ECONNREFUSED");
		};
		const res = await get();
		expect(res.statusCode).toBe(200);
		expect(res.json().redis).toEqual({
			available: false,
			error: "connect ECONNREFUSED",
		});
		expect(res.json().postgres.runs.queued).toBe(3);
	});
});
