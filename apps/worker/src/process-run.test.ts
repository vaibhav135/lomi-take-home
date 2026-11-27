import { type Db, getValueStatuses } from "@lomi/db";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { processRun } from "./process-run.js";
import {
	addVersion,
	invoiceExtractor,
	resetWithFixtures,
	runRow,
	setupDb,
} from "./testing/setup.js";

let db: Db;
let sql: postgres.Sql;
let v1Run: string;

beforeAll(async () => {
	({ db, sql } = await setupDb());
});
afterAll(() => sql.end());
beforeEach(async () => {
	v1Run = await resetWithFixtures(db, sql);
});

const values = (runId: string) => sql`
	select field, value, gap_reason, evidence_spans, carry_over_reason, previous_value_id
	from extracted_values where run_id = ${runId} order by field`;

describe("processRun", () => {
	it("extracts a queued run: values with spans, parsed text stored once, debug info kept", async () => {
		const result = await processRun(
			{ db, extractor: invoiceExtractor() },
			v1Run,
		);
		expect(result).toEqual({ outcome: "extracted", valueCount: 5 });

		const run = await runRow(sql, v1Run);
		expect(run).toMatchObject({
			status: "extracted",
			model: "fake",
			error: null,
		});
		expect(run.prompt).toEqual(expect.stringContaining("invoice_number"));
		expect(run.finished_at).not.toBeNull();

		const [version] =
			await sql`select parsed_text, parser from document_versions where id = ${run.version_id as string}`;
		expect(version?.parser).toMatch(/^unpdf@/);
		const rows = await values(v1Run);
		const total = rows.find((r) => r.field === "total_amount");
		const span = total?.evidence_spans[0];
		expect(version?.parsed_text.slice(span.start, span.end)).toBe(
			"Total Due: $5,230.29",
		);
		expect(
			rows.every(
				(r) => r.carry_over_reason === null && r.previous_value_id === null,
			),
		).toBe(true);
	});

	it("is idempotent: processing the same run again writes nothing new", async () => {
		await processRun({ db, extractor: invoiceExtractor() }, v1Run);
		const again = await processRun(
			{ db, extractor: invoiceExtractor() },
			v1Run,
		);
		expect(again.outcome).toBe("skipped");
		expect(await values(v1Run)).toHaveLength(5);
	});

	it("never claims a cancelled run", async () => {
		await sql`update extraction_runs set status = 'cancelled' where id = ${v1Run}`;
		const extractor = invoiceExtractor();
		expect((await processRun({ db, extractor }, v1Run)).outcome).toBe(
			"skipped",
		);
		expect(extractor.calls).toHaveLength(0);
	});

	it("discards its result if the run is cancelled while the LLM is working", async () => {
		const base = invoiceExtractor();
		const extractor = {
			async extract(input: Parameters<typeof base.extract>[0]) {
				await sql`update extraction_runs set status = 'cancelled' where id = ${v1Run}`;
				return base.extract(input);
			},
		};
		expect((await processRun({ db, extractor }, v1Run)).outcome).toBe(
			"skipped",
		);
		expect((await runRow(sql, v1Run)).status).toBe("cancelled");
		expect(await values(v1Run)).toHaveLength(0);
	});

	it("stores the token usage the extractor reports", async () => {
		const base = invoiceExtractor();
		const extractor = {
			async extract(input: Parameters<typeof base.extract>[0]) {
				return {
					...(await base.extract(input)),
					usage: { inputTokens: 1785, outputTokens: 279 },
				};
			},
		};
		await processRun({ db, extractor }, v1Run);
		expect(await runRow(sql, v1Run)).toMatchObject({
			input_tokens: 1785,
			output_tokens: 279,
		});
	});

	it("records the attempt number for display", async () => {
		await processRun({ db, extractor: invoiceExtractor() }, v1Run, 2);
		expect((await runRow(sql, v1Run)).attempts_made).toBe(2);
	});
});

describe("processRun: carry-over (the brief's acceptance test, end to end)", () => {
	async function approveAll(runId: string) {
		await sql`insert into reviews (value_id, action) select id, 'approve' from extracted_values where run_id = ${runId}`;
	}

	it("after v1 is approved, v2 leaves exactly due_date and total_amount to re-review", async () => {
		await processRun({ db, extractor: invoiceExtractor() }, v1Run);
		await approveAll(v1Run);
		const v2Run = await addVersion(
			sql,
			"doc-invoice-001",
			2,
			"invoice-001.v2.pdf",
		);

		await processRun({ db, extractor: invoiceExtractor() }, v2Run);

		const run = await runRow(sql, v2Run);
		const statuses = await getValueStatuses(db, run.version_id as string);
		expect(
			Object.fromEntries(statuses.map((s) => [s.field, s.status])),
		).toEqual({
			due_date: "pending",
			invoice_number: "carried_over",
			issue_date: "carried_over",
			total_amount: "pending",
			vendor_name: "carried_over",
		});
		const rows = await values(v2Run);
		expect(rows.find((r) => r.field === "due_date")?.carry_over_reason).toBe(
			"value_changed",
		);
		expect(rows.every((r) => r.previous_value_id !== null)).toBe(true);

		// Nothing from v1 is touched.
		const v1Statuses = await getValueStatuses(
			db,
			(await runRow(sql, v1Run)).version_id as string,
		);
		expect(v1Statuses.every((s) => s.status === "approved")).toBe(true);
	});

	it("carries a correction (with its note) when the evidence is unchanged", async () => {
		await processRun({ db, extractor: invoiceExtractor() }, v1Run);
		await sql`
			insert into reviews (value_id, action, corrected_value, note)
			select id, 'correct', 'Meridian Office Supplies LLC', 'normalise casing'
			from extracted_values where run_id = ${v1Run} and field = 'vendor_name'`;
		const v2Run = await addVersion(
			sql,
			"doc-invoice-001",
			2,
			"invoice-001.v2.pdf",
		);
		await processRun({ db, extractor: invoiceExtractor() }, v2Run);

		const [review] = await sql`
			select r.action, r.corrected_value, r.note, r.source, r.carried_from_review_id
			from reviews r join extracted_values v on v.id = r.value_id
			where v.run_id = ${v2Run} and v.field = 'vendor_name'`;
		expect(review).toMatchObject({
			action: "correct",
			corrected_value: "Meridian Office Supplies LLC",
			note: "normalise casing",
			source: "carried_over",
		});
		expect(review?.carried_from_review_id).not.toBeNull();
	});

	it("compares against the latest EXTRACTED version, skipping failed ones", async () => {
		await processRun({ db, extractor: invoiceExtractor() }, v1Run);
		await approveAll(v1Run);
		await addVersion(sql, "doc-invoice-001", 2, "invoice-001.v2.pdf", "failed");
		const v3Run = await addVersion(
			sql,
			"doc-invoice-001",
			3,
			"invoice-001.v2.pdf",
		);

		await processRun({ db, extractor: invoiceExtractor() }, v3Run);

		const statuses = await getValueStatuses(
			db,
			(await runRow(sql, v3Run)).version_id as string,
		);
		expect(statuses.filter((s) => s.status === "carried_over")).toHaveLength(3);
	});
});
