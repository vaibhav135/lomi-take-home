import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "./client.js";
import { documents, documentVersions, extractionRuns } from "./schema.js";

type Manifest = {
	id: string;
	type: string;
	title: string;
	versions: { version: number; file: string }[];
}[];

export type SeedResult = { seeded: string[]; skipped: string[] };

/** Seed version 1 of every document in `<fixturesDir>/documents.json`, each with a queued run. Idempotent. */
export async function seedFixtures(
	db: Db,
	fixturesDir: string,
): Promise<SeedResult> {
	const manifest: Manifest = JSON.parse(
		await readFile(join(fixturesDir, "documents.json"), "utf8"),
	);
	const result: SeedResult = { seeded: [], skipped: [] };

	for (const doc of manifest) {
		const v1 = doc.versions.find((v) => v.version === 1);
		if (!v1) throw new Error(`fixture ${doc.id} has no version 1`);
		const pdf = await readFile(join(fixturesDir, v1.file));

		const seeded = await db.transaction(async (tx) => {
			// Insert-or-skip in one statement: race-free, unlike "select, then insert".
			const [inserted] = await tx
				.insert(documents)
				.values({ id: doc.id, type: doc.type, title: doc.title })
				.onConflictDoNothing()
				.returning({ id: documents.id });
			if (!inserted) return false;

			const [version] = await tx
				.insert(documentVersions)
				.values({
					documentId: doc.id,
					versionNo: 1,
					fileSha256: createHash("sha256").update(pdf).digest("hex"),
					pdf,
				})
				.returning({ id: documentVersions.id });
			if (!version)
				throw new Error(`version insert returned no row for ${doc.id}`);
			// Postgres only: the worker's reconciler sees the queued run and enqueues it.
			await tx
				.insert(extractionRuns)
				.values({ versionId: version.id, documentId: doc.id });
			return true;
		});
		(seeded ? result.seeded : result.skipped).push(doc.id);
	}
	return result;
}
