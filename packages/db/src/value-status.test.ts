import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client.js";
import { createTestDb, truncateAll } from "./testing/test-db.js";
import { getProgress, getValueStatuses } from "./value-status.js";

let db: Db;
let sql: postgres.Sql;

beforeAll(async () => {
	({ db, sql } = await createTestDb("lomi_test_db"));
});
afterAll(() => sql.end());

let versionId: string;
const valueIds: Record<string, string> = {};

/** One extracted version with five values, none reviewed yet. */
beforeEach(async () => {
	await truncateAll(sql);
	await sql`insert into documents (id, type, title) values ('doc-1', 'invoice', 'Test')`;
	const [v] = await sql`
		insert into document_versions (document_id, version_no, file_sha256, pdf)
		values ('doc-1', 1, 'sha', ${Buffer.from("%PDF")}) returning id`;
	versionId = v?.id;
	const [r] = await sql`
		insert into extraction_runs (version_id, document_id, status)
		values (${versionId}, 'doc-1', 'extracted') returning id`;
	for (const field of [
		"a_pending",
		"b_approved",
		"c_corrected",
		"d_carried",
		"e_reapproved",
	]) {
		const [row] = await sql`
			insert into extracted_values (version_id, run_id, field, field_type, value)
			values (${versionId}, ${r?.id}, ${field}, 'string', 'x') returning id`;
		valueIds[field] = row?.id;
	}
});

const approve = (field: string, source = "human") =>
	sql`insert into reviews (value_id, action, source) values (${valueIds[field] as string}, 'approve', ${source})`;
const correct = (field: string) =>
	sql`insert into reviews (value_id, action, corrected_value) values (${valueIds[field] as string}, 'correct', 'y')`;

describe("derived value status", () => {
	it("is pending with no review, and follows the LATEST review otherwise", async () => {
		await approve("b_approved");
		await correct("c_corrected");
		await approve("d_carried", "carried_over");
		await correct("e_reapproved");
		await approve("e_reapproved"); // later review wins: corrected → approved

		const statuses = await getValueStatuses(db, versionId);
		expect(
			Object.fromEntries(statuses.map((s) => [s.field, s.status])),
		).toEqual({
			a_pending: "pending",
			b_approved: "approved",
			c_corrected: "corrected",
			d_carried: "carried_over",
			e_reapproved: "approved",
		});
	});

	it("orders rows by field so the UI is stable", async () => {
		const statuses = await getValueStatuses(db, versionId);
		expect(statuses.map((s) => s.field)).toEqual([
			"a_pending",
			"b_approved",
			"c_corrected",
			"d_carried",
			"e_reapproved",
		]);
	});

	it("counts progress per status, including zeros", async () => {
		expect(await getProgress(db, versionId)).toEqual({
			pending: 5,
			approved: 0,
			corrected: 0,
			carried_over: 0,
		});

		await approve("b_approved");
		await correct("c_corrected");
		await approve("d_carried", "carried_over");
		expect(await getProgress(db, versionId)).toEqual({
			pending: 2,
			approved: 1,
			corrected: 1,
			carried_over: 1,
		});
	});

	it("returns nothing for an unknown version", async () => {
		const unknown = "00000000-0000-0000-0000-000000000000";
		expect(await getValueStatuses(db, unknown)).toEqual([]);
		expect(await getProgress(db, unknown)).toEqual({
			pending: 0,
			approved: 0,
			corrected: 0,
			carried_over: 0,
		});
	});
});
