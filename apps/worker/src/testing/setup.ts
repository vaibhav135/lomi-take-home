import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Db, seedFixtures } from "@lomi/db";
import { createTestDb, truncateAll } from "@lomi/db/testing";
import type { LlmFieldOutput } from "@lomi/domain";
import { FakeExtractor } from "@lomi/extraction";
import type postgres from "postgres";

export const FIXTURES = fileURLToPath(
	new URL("../../../../fixtures", import.meta.url),
);
export const TEST_REDIS_URL =
	process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15";

export async function setupDb(): Promise<{ db: Db; sql: postgres.Sql }> {
	return createTestDb("lomi_test_worker");
}

/** Fresh database with the three fixture documents seeded (v1 + a queued run each). Returns the invoice's run id. */
export async function resetWithFixtures(
	db: Db,
	sql: postgres.Sql,
): Promise<string> {
	await truncateAll(sql);
	await seedFixtures(db, FIXTURES);
	const [row] = await sql`
		select r.id from extraction_runs r join document_versions v on v.id = r.version_id
		where v.document_id = 'doc-invoice-001' and v.version_no = 1`;
	return row?.id as string;
}

/** Add a new version of a document from a fixture PDF, with a run in the given status. Returns the run id. */
export async function addVersion(
	sql: postgres.Sql,
	documentId: string,
	versionNo: number,
	file: string,
	runStatus = "queued",
): Promise<string> {
	const pdf = readFileSync(`${FIXTURES}/documents/${file}`);
	const [v] = await sql`
		insert into document_versions (document_id, version_no, file_sha256, pdf)
		values (${documentId}, ${versionNo}, ${createHash("sha256").update(pdf).digest("hex")}, ${pdf}) returning id`;
	const [r] = await sql`
		insert into extraction_runs (version_id, document_id, status)
		values (${v?.id}, ${documentId}, ${runStatus}) returning id`;
	return r?.id as string;
}

export async function runRow(sql: postgres.Sql, runId: string) {
	const [row] = await sql`select * from extraction_runs where id = ${runId}`;
	return row as Record<string, unknown> & {
		status: string;
		error: string | null;
		attempts_made: number;
	};
}

const found = (value: string, evidence: string): LlmFieldOutput => ({
	value,
	evidence,
	gap_reason: null,
});

/** Answers like a perfect model would for invoice v1 / v2 (it reads the revised marker from the text). */
export function invoiceExtractor(): FakeExtractor {
	return new FakeExtractor(({ text }) => {
		const revised = text.includes("INVOICE (REVISED)");
		return {
			invoice_number: found("INV-2025-0847", "Invoice Number: INV-2025-0847"),
			issue_date: found("2025-09-14", "Issue Date: 2025-09-14"),
			due_date: revised
				? found("2025-11-13", "Due Date: 2025-11-13")
				: found("2025-10-14", "Due Date: 2025-10-14"),
			vendor_name: found(
				"MERIDIAN OFFICE SUPPLIES LLC",
				"MERIDIAN OFFICE SUPPLIES LLC",
			),
			total_amount: revised
				? found("6126.45", "Total Due: $6,126.45")
				: found("5230.29", "Total Due: $5,230.29"),
		};
	});
}

/** Poll Postgres until the run reaches one of `statuses` (BullMQ runs asynchronously). */
export async function waitForStatus(
	sql: postgres.Sql,
	runId: string,
	statuses: string[],
	timeoutMs = 15_000,
) {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const row = await runRow(sql, runId);
		if (statuses.includes(row.status)) return row;
		if (Date.now() > deadline)
			throw new Error(
				`run ${runId} stuck in ${row.status}, wanted ${statuses.join("/")}`,
			);
		await new Promise((r) => setTimeout(r, 50));
	}
}
