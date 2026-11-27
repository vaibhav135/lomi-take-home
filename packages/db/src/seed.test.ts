import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client.js";
import { seedFixtures } from "./seed.js";
import { createTestDb, truncateAll } from "./testing/test-db.js";

const FIXTURES = fileURLToPath(new URL("../../../fixtures", import.meta.url));

let db: Db;
let sql: postgres.Sql;
beforeAll(async () => {
	({ db, sql } = await createTestDb("lomi_test_db"));
});
afterAll(() => sql.end());
beforeEach(() => truncateAll(sql));

describe("seedFixtures", () => {
	it("seeds version 1 of each fixture document with a queued run", async () => {
		const result = await seedFixtures(db, FIXTURES);
		expect(result.seeded.sort()).toEqual([
			"doc-invoice-001",
			"doc-lease-001",
			"doc-report-001",
		]);

		const rows = await sql`
			select d.id, d.type, v.version_no, v.file_sha256, r.status
			from documents d
			join document_versions v on v.document_id = d.id
			join extraction_runs r on r.version_id = v.id
			order by d.id`;
		expect(rows.map((r) => [r.id, r.type, r.version_no, r.status])).toEqual([
			["doc-invoice-001", "invoice", 1, "queued"],
			["doc-lease-001", "lease", 1, "queued"],
			["doc-report-001", "market_report", 1, "queued"],
		]);
	});

	it("stores the exact PDF bytes and their sha256", async () => {
		await seedFixtures(db, FIXTURES);
		const original = readFileSync(`${FIXTURES}/documents/invoice-001.pdf`);
		const [row] = await sql`
			select pdf, file_sha256 from document_versions where document_id = 'doc-invoice-001'`;
		expect(Buffer.compare(row?.pdf, original)).toBe(0);
		expect(row?.file_sha256).toBe(
			createHash("sha256").update(original).digest("hex"),
		);
	});

	it("never seeds version 2 (it exists to exercise re-extraction)", async () => {
		await seedFixtures(db, FIXTURES);
		const [row] =
			await sql`select count(*)::int as n from document_versions where version_no > 1`;
		expect(row?.n).toBe(0);
	});

	it("is idempotent: a second run skips everything and changes nothing", async () => {
		await seedFixtures(db, FIXTURES);
		const result = await seedFixtures(db, FIXTURES);
		expect(result.seeded).toEqual([]);
		expect(result.skipped).toHaveLength(3);
		const [counts] = await sql`
			select (select count(*) from documents)::int as docs,
			       (select count(*) from document_versions)::int as versions,
			       (select count(*) from extraction_runs)::int as runs`;
		expect(counts).toEqual({ docs: 3, versions: 3, runs: 3 });
	});
});
