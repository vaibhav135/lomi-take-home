import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
	completeRun,
	createContext,
	multipart,
	pdf,
	reset,
	runOf,
	type TestContext,
} from "./testing/helpers.js";

let ctx: TestContext;
let ids: Record<string, string>;
beforeAll(async () => {
	ctx = await createContext();
});
afterAll(async () => {
	await ctx.app.close();
	await ctx.sql.end();
});
beforeEach(async () => {
	await reset(ctx);
	const run = await runOf(ctx.sql, "doc-invoice-001");
	ids = await completeRun(
		ctx.sql,
		run.id,
		"Due Date: 2025-10-14\nTotal Due: $5,230.29",
		[
			{
				field: "due_date",
				type: "date",
				value: "2025-10-14",
				quote: "Due Date: 2025-10-14",
			},
			{
				field: "total_amount",
				type: "money",
				value: "5230.29",
				quote: "Total Due: $5,230.29",
			},
			{ field: "issue_date", type: "date", value: null },
		],
	);
});

const review = (valueId: string | undefined, body: unknown) =>
	ctx.app.inject({
		method: "POST",
		url: `/values/${valueId}/review`,
		payload: body as object,
	});

describe("POST /values/:id/review", () => {
	it("approves a value as-is", async () => {
		const res = await review(ids.due_date, { action: "approve" });
		expect(res.statusCode).toBe(200);
		expect(res.json()).toMatchObject({
			status: "approved",
			effectiveValue: "2025-10-14",
			review: { action: "approve", source: "human" },
		});
	});

	it("corrects a value beside the extracted one (the LLM's value is never overwritten)", async () => {
		const res = await review(ids.total_amount, {
			action: "correct",
			value: "5320.29",
			note: "digits swapped",
		});
		expect(res.statusCode).toBe(200);
		expect(res.json()).toMatchObject({
			status: "corrected",
			value: "5230.29",
			effectiveValue: "5320.29",
			review: {
				action: "correct",
				correctedValue: "5320.29",
				note: "digits swapped",
			},
		});
	});

	it("fills a gap with a correction", async () => {
		const res = await review(ids.issue_date, {
			action: "correct",
			value: "2025-09-14",
		});
		expect(res.json()).toMatchObject({
			status: "corrected",
			value: null,
			effectiveValue: "2025-09-14",
		});
	});

	it("stores a 'correction' identical to the extracted value as an approval", async () => {
		const res = await review(ids.due_date, {
			action: "correct",
			value: "2025-10-14",
		});
		expect(res.json()).toMatchObject({
			status: "approved",
			review: { action: "approve" },
		});
	});

	it("rejects a correction in the wrong format for the field", async () => {
		const res = await review(ids.due_date, {
			action: "correct",
			value: "Oct 15, 2025",
		});
		expect(res.statusCode).toBe(400);
		expect(res.json()).toMatchObject({
			error: "invalid_value",
			message: expect.stringContaining("YYYY-MM-DD"),
		});
	});

	it("keeps history: the latest review wins, earlier ones remain", async () => {
		await review(ids.due_date, { action: "correct", value: "2025-10-15" });
		const res = await review(ids.due_date, { action: "approve" });
		expect(res.json().status).toBe("approved");
		const [count] =
			await ctx.sql`select count(*)::int as n from reviews where value_id = ${ids.due_date as string}`;
		expect(count?.n).toBe(2);
	});

	it("rejects malformed requests", async () => {
		expect((await review(ids.due_date, { action: "reject" })).statusCode).toBe(
			400,
		);
		expect(
			(await review(ids.due_date, { action: "correct", value: "" })).statusCode,
		).toBe(400);
	});

	it("404s for an unknown value", async () => {
		expect(
			(
				await review("00000000-0000-0000-0000-000000000000", {
					action: "approve",
				})
			).statusCode,
		).toBe(404);
	});

	it("refuses to review a version that is no longer current", async () => {
		await ctx.app.inject({
			method: "POST",
			url: "/documents/doc-invoice-001/versions",
			...multipart({}, { name: "v2.pdf", content: pdf("invoice-001.v2.pdf") }),
		});
		const res = await review(ids.due_date, { action: "approve" });
		expect(res.statusCode).toBe(409);
		expect(res.json().error).toBe("not_current_version");
	});
});
