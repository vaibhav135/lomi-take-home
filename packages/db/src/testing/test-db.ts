import postgres from "postgres";
import { createDb } from "../client.js";
import { runMigrations } from "../migrate.js";

const ADMIN_URL =
	process.env.DATABASE_URL ?? "postgres://lomi:lomi@localhost:5432/lomi";

/**
 * A migrated test database on the compose Postgres (created on first use).
 * One per package: turbo runs packages' tests in parallel, and a shared database
 * would let one suite truncate tables under another.
 */
export async function createTestDb(name: string) {
	if (!/^lomi_test_[a-z_]+$/.test(name))
		throw new Error(
			`test database name must look like lomi_test_<package>: ${name}`,
		);
	const admin = postgres(ADMIN_URL, { max: 1 });
	const [exists] =
		await admin`select 1 from pg_database where datname = ${name}`;
	if (!exists) await admin.unsafe(`create database ${name}`); // name validated above; identifiers cannot be parameters
	await admin.end();

	const url = new URL(ADMIN_URL);
	url.pathname = `/${name}`;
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
