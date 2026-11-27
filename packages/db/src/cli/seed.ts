import { fileURLToPath } from "node:url";
import { createDb } from "../client.js";
import { seedFixtures } from "../seed.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const fixturesDir =
	process.env.FIXTURES_DIR ??
	fileURLToPath(new URL("../../../../fixtures", import.meta.url));

const { db, sql } = createDb(url, { max: 1 });
try {
	const { seeded, skipped } = await seedFixtures(db, fixturesDir);
	console.log(
		`seeded: ${seeded.join(", ") || "none"}; skipped (already present): ${skipped.join(", ") || "none"}`,
	);
} finally {
	await sql.end();
}
