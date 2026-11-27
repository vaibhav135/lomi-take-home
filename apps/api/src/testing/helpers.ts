import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Db, seedFixtures } from "@lomi/db";
import { createTestDb, truncateAll } from "@lomi/db/testing";
import type { FastifyInstance } from "fastify";
import type postgres from "postgres";
import { buildApp } from "../app.js";

export const FIXTURES = fileURLToPath(
	new URL("../../../../fixtures", import.meta.url),
);
export const pdf = (file: string) =>
	readFileSync(`${FIXTURES}/documents/${file}`);

export type QueueCounts = {
	waiting: number;
	active: number;
	delayed: number;
	failed: number;
};
const ZERO_COUNTS: QueueCounts = {
	waiting: 0,
	active: 0,
	delayed: 0,
	failed: 0,
};

export type TestContext = {
	queueCounts: () => Promise<QueueCounts>;
	app: FastifyInstance;
	db: Db;
	sql: postgres.Sql;
	enqueued: string[];
	failEnqueue: boolean;
};

export async function createContext(): Promise<TestContext> {
	const { db, sql } = await createTestDb("lomi_test_api");
	const ctx = {
		db,
		sql,
		enqueued: [] as string[],
		failEnqueue: false,
	} as TestContext;
	ctx.app = await buildApp({
		db,
		queueCounts: () => ctx.queueCounts(),
		enqueue: async (runId) => {
			if (ctx.failEnqueue) throw new Error("redis is down");
			ctx.enqueued.push(runId);
		},
	});
	return ctx;
}

export async function reset(ctx: TestContext): Promise<void> {
	await truncateAll(ctx.sql);
	await seedFixtures(ctx.db, FIXTURES);
	ctx.enqueued.length = 0;
	ctx.failEnqueue = false;
	ctx.queueCounts = async () => ZERO_COUNTS;
}

/** Build a multipart/form-data body by hand (light-my-request has no FormData support). */
export function multipart(
	fields: Record<string, string>,
	file?: { name: string; content: Buffer; type?: string },
) {
	const boundary = `----lomi${Math.random().toString(16).slice(2)}`;
	const parts: Buffer[] = [];
	for (const [name, value] of Object.entries(fields)) {
		parts.push(
			Buffer.from(
				`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
			),
		);
	}
	if (file) {
		parts.push(
			Buffer.from(
				`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type ?? "application/pdf"}\r\n\r\n`,
			),
			file.content,
			Buffer.from("\r\n"),
		);
	}
	parts.push(Buffer.from(`--${boundary}--\r\n`));
	return {
		payload: Buffer.concat(parts),
		headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
	};
}

/** The run of a document's given version. */
export async function runOf(
	sql: postgres.Sql,
	documentId: string,
	versionNo = 1,
) {
	const [row] = await sql`
		select r.id, r.status from extraction_runs r join document_versions v on v.id = r.version_id
		where v.document_id = ${documentId} and v.version_no = ${versionNo}
		order by r.created_at desc limit 1`;
	return row as { id: string; status: string };
}

/** Pretend the worker finished a run: parsed text + values (spans computed from the quote). */
export async function completeRun(
	sql: postgres.Sql,
	runId: string,
	text: string,
	values: {
		field: string;
		type: string;
		value: string | null;
		quote?: string;
		previousValueId?: string;
		reason?: string;
	}[],
) {
	const [run] =
		await sql`update extraction_runs set status = 'extracted', finished_at = now() where id = ${runId} returning version_id`;
	await sql`update document_versions set parsed_text = ${text}, parser = 'test' where id = ${run?.version_id}`;
	const ids: Record<string, string> = {};
	for (const v of values) {
		const start = v.quote ? text.indexOf(v.quote) : -1;
		const spans =
			start >= 0 && v.quote ? [{ start, end: start + v.quote.length }] : [];
		const [row] = await sql`
			insert into extracted_values
				(version_id, run_id, field, field_type, value, gap_reason, evidence_quote, evidence_spans, previous_value_id, carry_over_reason)
			values (${run?.version_id}, ${runId}, ${v.field}, ${v.type}, ${v.value}, ${v.value === null ? "not found" : null},
				${v.quote ?? null}, ${JSON.stringify(spans)}::jsonb, ${v.previousValueId ?? null}, ${v.reason ?? null})
			returning id`;
		ids[v.field] = row?.id;
	}
	return ids;
}
