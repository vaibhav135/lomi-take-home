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
beforeAll(async () => {
	ctx = await createContext();
});
afterAll(async () => {
	await ctx.app.close();
	await ctx.sql.end();
});
beforeEach(() => reset(ctx));

const upload = (
	fields: Record<string, string>,
	file?: Parameters<typeof multipart>[1],
) =>
	ctx.app.inject({
		method: "POST",
		url: "/documents",
		...multipart(fields, file),
	});
const uploadVersion = (id: string, file = pdf("invoice-001.v2.pdf")) =>
	ctx.app.inject({
		method: "POST",
		url: `/documents/${id}/versions`,
		...multipart({}, { name: "invoice-v2.pdf", content: file }),
	});

const INVOICE_TEXT =
	"Invoice Number: INV-2025-0847\nDue Date: 2025-10-14\nTotal Due: $5,230.29";

describe("POST /documents", () => {
	it("answers 202 with a queued document and enqueues its run (never waits for the LLM)", async () => {
		const res = await upload(
			{ type: "lease" },
			{ name: "my-lease.pdf", content: pdf("../extra/lease-juniper.pdf") },
		);
		expect(res.statusCode).toBe(202);
		const body = res.json();
		expect(body).toMatchObject({
			type: "lease",
			title: "my-lease.pdf",
			currentVersion: { versionNo: 1, run: { status: "queued" } },
		});
		const run = await runOf(ctx.sql, body.id);
		expect(ctx.enqueued).toEqual([run.id]);
	});

	it("uses the given title when there is one", async () => {
		const res = await upload(
			{ type: "lease", title: "Harbor St lease" },
			{ name: "x.pdf", content: pdf("../extra/lease-juniper.pdf") },
		);
		expect(res.json().title).toBe("Harbor St lease");
	});

	it("still answers 202 when the queue is down: the run stays queued for the reconciler", async () => {
		ctx.failEnqueue = true;
		const res = await upload(
			{ type: "lease" },
			{ name: "l.pdf", content: pdf("../extra/lease-juniper.pdf") },
		);
		expect(res.statusCode).toBe(202);
		expect((await runOf(ctx.sql, res.json().id)).status).toBe("queued");
	});

	it("rejects an unknown document type", async () => {
		const res = await upload(
			{ type: "receipt" },
			{ name: "r.pdf", content: pdf("../extra/lease-juniper.pdf") },
		);
		expect(res.statusCode).toBe(400);
		expect(res.json().error).toBe("invalid_type");
	});

	it("rejects a file that is not a PDF, whatever its content type says", async () => {
		const res = await upload(
			{ type: "lease" },
			{
				name: "fake.pdf",
				content: Buffer.from("hello"),
				type: "application/pdf",
			},
		);
		expect(res.statusCode).toBe(400);
		expect(res.json().error).toBe("not_a_pdf");
	});

	it("rejects a request without a file", async () => {
		const res = await upload({ type: "lease" });
		expect(res.statusCode).toBe(400);
		expect(res.json().error).toBe("missing_file");
	});
});

describe("POST /documents/:id/versions", () => {
	it("409s while the current version is still extracting, saying what to do", async () => {
		const res = await uploadVersion("doc-invoice-001"); // seeded v1 is queued
		expect(res.statusCode).toBe(409);
		expect(res.json()).toMatchObject({
			error: "extraction_in_progress",
			activeVersion: 1,
			runStatus: "queued",
			cancelUrl: "/documents/doc-invoice-001/cancel",
		});
	});

	it.each(["extracted", "failed", "cancelled"])(
		"accepts a new version once the previous run is %s",
		async (status) => {
			await ctx.sql`update extraction_runs set status = ${status} where document_id = 'doc-invoice-001'`;
			const res = await uploadVersion("doc-invoice-001");
			expect(res.statusCode).toBe(202);
			expect(res.json().currentVersion).toMatchObject({
				versionNo: 2,
				run: { status: "queued" },
			});
			expect(ctx.enqueued).toHaveLength(1);
		},
	);

	it("lets exactly one of two simultaneous uploads through (enforced by Postgres)", async () => {
		await ctx.sql`update extraction_runs set status = 'extracted' where document_id = 'doc-invoice-001'`;
		const results = await Promise.all([
			uploadVersion("doc-invoice-001"),
			uploadVersion("doc-invoice-001"),
		]);
		expect(results.map((r) => r.statusCode).sort()).toEqual([202, 409]);
		const [versions] =
			await ctx.sql`select count(*)::int as n from document_versions where document_id = 'doc-invoice-001'`;
		expect(versions?.n).toBe(2);
	});

	it("404s for an unknown document", async () => {
		expect((await uploadVersion("doc-nope")).statusCode).toBe(404);
	});
});

describe("uploading the same file again (idempotent upload)", () => {
	const versionCount = async (id: string) =>
		(
			await ctx.sql`select count(*)::int as n from document_versions where document_id = ${id}`
		)[0]?.n;

	it("answers 200 with the existing version when the new version is the same file, even mid-extraction", async () => {
		const res = await uploadVersion("doc-invoice-001", pdf("invoice-001.pdf")); // identical to the seeded v1
		expect(res.statusCode).toBe(200);
		expect(res.json().currentVersion.versionNo).toBe(1);
		expect(await versionCount("doc-invoice-001")).toBe(1);
		expect(ctx.enqueued).toEqual([]);
	});

	it("still 409s for a different file during extraction", async () => {
		expect(
			(await uploadVersion("doc-invoice-001", pdf("invoice-001.v2.pdf")))
				.statusCode,
		).toBe(409);
	});

	it("answers 200 with the existing document when the same file is uploaded again with the same type", async () => {
		const res = await upload(
			{ type: "lease" },
			{ name: "again.pdf", content: pdf("lease-excerpt-001.pdf") },
		);
		expect(res.statusCode).toBe(200);
		expect(res.json().id).toBe("doc-lease-001");
		const [docs] = await ctx.sql`select count(*)::int as n from documents`;
		expect(docs?.n).toBe(3);
		expect(ctx.enqueued).toEqual([]);
	});

	it("creates a new document when the same bytes are uploaded as a different type", async () => {
		const res = await upload(
			{ type: "invoice" },
			{ name: "x.pdf", content: pdf("lease-excerpt-001.pdf") },
		);
		expect(res.statusCode).toBe(202);
		expect(res.json().id).not.toBe("doc-lease-001");
	});
});

describe("GET /documents", () => {
	it("lists every document with its current version's status and progress", async () => {
		const res = await ctx.app.inject({ method: "GET", url: "/documents" });
		expect(res.statusCode).toBe(200);
		const docs = res.json();
		expect(docs.map((d: { id: string }) => d.id).sort()).toEqual([
			"doc-invoice-001",
			"doc-lease-001",
			"doc-report-001",
		]);
		expect(docs[0]).toMatchObject({
			currentVersion: { versionNo: 1, run: { status: "queued" } },
			progress: { pending: 0, approved: 0, corrected: 0, carried_over: 0 },
		});
	});
});

describe("GET /documents/:id", () => {
	it("returns the current version with values, statuses, spans and parsed text", async () => {
		const run = await runOf(ctx.sql, "doc-invoice-001");
		await completeRun(ctx.sql, run.id, INVOICE_TEXT, [
			{
				field: "invoice_number",
				type: "string",
				value: "INV-2025-0847",
				quote: "Invoice Number: INV-2025-0847",
			},
			{ field: "due_date", type: "date", value: null },
		]);
		const res = await ctx.app.inject({
			method: "GET",
			url: "/documents/doc-invoice-001",
		});
		expect(res.statusCode).toBe(200);
		const doc = res.json();
		expect(doc.version).toMatchObject({
			versionNo: 1,
			parsedText: INVOICE_TEXT,
			run: { status: "extracted" },
		});
		expect(doc.versions).toHaveLength(1);
		const byField = Object.fromEntries(
			doc.version.values.map((v: { field: string }) => [v.field, v]),
		);
		expect(byField.invoice_number).toMatchObject({
			status: "pending",
			effectiveValue: "INV-2025-0847",
			evidenceSpans: [{ start: 0, end: 29 }],
			previous: null,
		});
		expect(byField.due_date).toMatchObject({
			value: null,
			gapReason: "not found",
			status: "pending",
		});
		expect(doc.progress).toEqual({
			pending: 2,
			approved: 0,
			corrected: 0,
			carried_over: 0,
		});
	});

	it("shows the previous version's value and review beside a changed value; old versions stay queryable", async () => {
		const v1 = await runOf(ctx.sql, "doc-invoice-001");
		const v1Ids = await completeRun(ctx.sql, v1.id, INVOICE_TEXT, [
			{
				field: "due_date",
				type: "date",
				value: "2025-10-14",
				quote: "Due Date: 2025-10-14",
			},
		]);
		await ctx.sql`insert into reviews (value_id, action, note) values (${v1Ids.due_date as string}, 'approve', 'checked')`;
		await uploadVersion("doc-invoice-001");
		const v2 = await runOf(ctx.sql, "doc-invoice-001", 2);
		await completeRun(ctx.sql, v2.id, "Due Date: 2025-11-13", [
			{
				field: "due_date",
				type: "date",
				value: "2025-11-13",
				quote: "Due Date: 2025-11-13",
				previousValueId: v1Ids.due_date,
				reason: "value_changed",
			},
		]);

		const current = (
			await ctx.app.inject({ method: "GET", url: "/documents/doc-invoice-001" })
		).json();
		expect(current.currentVersion.versionNo).toBe(2);
		expect(current.version.values[0]).toMatchObject({
			status: "pending",
			carryOverReason: "value_changed",
			previous: {
				versionNo: 1,
				value: "2025-10-14",
				evidenceQuote: "Due Date: 2025-10-14",
				review: { action: "approve", note: "checked", source: "human" },
			},
		});

		const old = await ctx.app.inject({
			method: "GET",
			url: "/documents/doc-invoice-001/versions/1",
		});
		expect(old.statusCode).toBe(200);
		expect(old.json().version.values[0]).toMatchObject({
			value: "2025-10-14",
			status: "approved",
		});
	});

	it("reports the token usage of each run", async () => {
		const run = await runOf(ctx.sql, "doc-lease-001");
		await ctx.sql`update extraction_runs set input_tokens = 1785, output_tokens = 279, model = 'claude-haiku-5-5' where id = ${run.id}`;
		const res = await ctx.app.inject({
			method: "GET",
			url: "/documents/doc-lease-001",
		});
		expect(res.json().version.run).toMatchObject({
			model: "claude-haiku-5-5",
			inputTokens: 1785,
			outputTokens: 279,
		});
	});

	it("404s for an unknown document or version", async () => {
		expect(
			(await ctx.app.inject({ method: "GET", url: "/documents/doc-nope" }))
				.statusCode,
		).toBe(404);
		expect(
			(
				await ctx.app.inject({
					method: "GET",
					url: "/documents/doc-invoice-001/versions/9",
				})
			).statusCode,
		).toBe(404);
	});
});

describe("GET /documents/:id/progress", () => {
	it("returns the counts for the current version", async () => {
		const res = await ctx.app.inject({
			method: "GET",
			url: "/documents/doc-lease-001/progress",
		});
		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({
			versionNo: 1,
			status: "queued",
			pending: 0,
			approved: 0,
			corrected: 0,
			carried_over: 0,
		});
	});
});

describe("POST /documents/:id/retry and /cancel", () => {
	it("retries a failed run with a new queued run for the same version", async () => {
		const failed = await runOf(ctx.sql, "doc-lease-001");
		await ctx.sql`update extraction_runs set status = 'failed', error = 'boom' where id = ${failed.id}`;
		const res = await ctx.app.inject({
			method: "POST",
			url: "/documents/doc-lease-001/retry",
		});
		expect(res.statusCode).toBe(202);
		const retried = await runOf(ctx.sql, "doc-lease-001");
		expect(retried.id).not.toBe(failed.id);
		expect(retried.status).toBe("queued");
		expect(ctx.enqueued).toEqual([retried.id]);
	});

	it("refuses to retry a run that did not fail", async () => {
		const res = await ctx.app.inject({
			method: "POST",
			url: "/documents/doc-lease-001/retry",
		});
		expect(res.statusCode).toBe(409);
		expect(res.json().error).toBe("not_retryable");
	});

	it("cancels an active run and is idempotent", async () => {
		const first = await ctx.app.inject({
			method: "POST",
			url: "/documents/doc-lease-001/cancel",
		});
		expect(first.statusCode).toBe(200);
		expect(first.json().currentVersion.run.status).toBe("cancelled");
		const again = await ctx.app.inject({
			method: "POST",
			url: "/documents/doc-lease-001/cancel",
		});
		expect(again.statusCode).toBe(200);
		expect(again.json().currentVersion.run.status).toBe("cancelled");
	});
});
