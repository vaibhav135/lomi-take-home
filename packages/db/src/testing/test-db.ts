import postgres from "postgres";
import { createDb } from "../client.js";
import { runMigrations } from "../migrate.js";

const ADMIN_URL =
	process.env.DATABASE_URL ?? "postgres://lomi:lomi@localhost:5432/lomi";

/** A migrated `lomi_test` database on the compose Postgres (created on first use). */
export async function createTestDb() {
	const admin = postgres(ADMIN_URL, { max: 1 });
	const [exists] =
		await admin`select 1 from pg_database where datname = 'lomi_test'`;
	if (!exists) await admin`create database lomi_test`;
	await admin.end();

	const url = new URL(ADMIN_URL);
	url.pathname = "/lomi_test";
	await runMigrations(url.toString());
	return createDb(url.toString(), { max: 2 });
}

export async function truncateAll(sql: postgres.Sql): Promise<void> {
	await sql`truncate documents, document_versions, extraction_runs, extracted_values, reviews restart identity cascade`;
}

/** Drizzle wraps driver errors; the Postgres SQLSTATE lives on the cause. */
export function pgErrorCode(error: unknown): string | undefined {
	const e = error as { code?: string; cause?: { code?: string } };
	return e.cause?.code ?? e.code;
}
