import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, pgErrorCode, truncateAll } from "./testing/test-db.js";

let sql: postgres.Sql;
let end: () => Promise<void>;

beforeAll(async () => {
	const t = await createTestDb("lomi_test_db");
	sql = t.sql;
	end = () => t.sql.end();
});
afterAll(() => end());
beforeEach(() => truncateAll(sql));

// --- tiny raw-SQL builders: these tests are about what POSTGRES guarantees ---
async function doc(id = "doc-1") {
	await sql`insert into documents (id, type, title) values (${id}, 'invoice', 'Test')`;
	return id;
}
async function version(documentId: string, versionNo = 1) {
	const [row] = await sql`
		insert into document_versions (document_id, version_no, file_sha256, pdf)
		values (${documentId}, ${versionNo}, ${`sha-${versionNo}`}, ${Buffer.from("%PDF")})
		returning id`;
	return row?.id as string;
}
async function run(versionId: string, documentId: string, status = "queued") {
	const [row] = await sql`
		insert into extraction_runs (version_id, document_id, status)
		values (${versionId}, ${documentId}, ${status}) returning id`;
	return row?.id as string;
}
async function value(versionId: string, runId: string, field = "due_date") {
	const [row] = await sql`
		insert into extracted_values (version_id, run_id, field, field_type, value, evidence_quote)
		values (${versionId}, ${runId}, ${field}, 'date', '2025-10-14', 'Due Date: 2025-10-14')
		returning id`;
	return row?.id as string;
}
async function expectPgError(promise: Promise<unknown>, code: string) {
	const error = await promise.then(
		() => undefined,
		(e: unknown) => e,
	);
	expect(error, `expected Postgres error ${code}`).toBeDefined();
	expect(pgErrorCode(error)).toBe(code);
}
const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";
const CHECK_VIOLATION = "23514";
const INVALID_ENUM = "22P02";

describe("document_versions", () => {
	it("rejects a duplicate version number for the same document", async () => {
		const d = await doc();
		await version(d, 1);
		await expectPgError(version(d, 1), UNIQUE_VIOLATION);
	});
});

describe("extraction_runs: one active run per document", () => {
	it("rejects a second queued/extracting run for the same document", async () => {
		const d = await doc();
		const v1 = await version(d, 1);
		const v2 = await version(d, 2);
		await run(v1, d, "extracting");
		await expectPgError(run(v2, d, "queued"), UNIQUE_VIOLATION);
	});

	it.each(["extracted", "failed", "cancelled"])(
		"allows a new run once the previous one is %s",
		async (finalStatus) => {
			const d = await doc();
			const v1 = await version(d, 1);
			const v2 = await version(d, 2);
			await run(v1, d, finalStatus);
			await expect(run(v2, d, "queued")).resolves.toBeTypeOf("string");
		},
	);

	it("does not block other documents", async () => {
		const a = await doc("doc-a");
		const b = await doc("doc-b");
		await run(await version(a), a, "extracting");
		await expect(run(await version(b), b, "queued")).resolves.toBeTypeOf(
			"string",
		);
	});

	it("rejects a document_id that does not match the version's document", async () => {
		const a = await doc("doc-a");
		const b = await doc("doc-b");
		const va = await version(a);
		await expectPgError(run(va, b), FOREIGN_KEY_VIOLATION);
	});

	it("rejects an unknown status", async () => {
		const d = await doc();
		await expectPgError(run(await version(d), d, "superseded"), INVALID_ENUM);
	});
});

describe("extracted_values", () => {
	it("rejects a duplicate field for the same version (re-running extraction cannot duplicate)", async () => {
		const d = await doc();
		const v = await version(d);
		const r = await run(v, d, "extracting");
		await value(v, r, "due_date");
		await expectPgError(value(v, r, "due_date"), UNIQUE_VIOLATION);
	});

	it("requires a gap to have a reason, and a value not to", async () => {
		const d = await doc();
		const v = await version(d);
		const r = await run(v, d, "extracting");
		await expectPgError(
			sql`insert into extracted_values (version_id, run_id, field, field_type, value, gap_reason)
				values (${v}, ${r}, 'due_date', 'date', null, null)`,
			CHECK_VIOLATION,
		);
		await expectPgError(
			sql`insert into extracted_values (version_id, run_id, field, field_type, value, gap_reason)
				values (${v}, ${r}, 'due_date', 'date', '2025-10-14', 'not found')`,
			CHECK_VIOLATION,
		);
	});
});

describe("reviews", () => {
	async function reviewable() {
		const d = await doc();
		const v = await version(d);
		return value(v, await run(v, d, "extracted"));
	}

	it("requires a corrected value exactly when the action is 'correct'", async () => {
		const valueId = await reviewable();
		await expectPgError(
			sql`insert into reviews (value_id, action, corrected_value) values (${valueId}, 'correct', null)`,
			CHECK_VIOLATION,
		);
		await expectPgError(
			sql`insert into reviews (value_id, action, corrected_value) values (${valueId}, 'approve', '2025-10-15')`,
			CHECK_VIOLATION,
		);
	});

	it("rejects an unknown action", async () => {
		const valueId = await reviewable();
		await expectPgError(
			sql`insert into reviews (value_id, action) values (${valueId}, 'reject')`,
			INVALID_ENUM,
		);
	});
});
