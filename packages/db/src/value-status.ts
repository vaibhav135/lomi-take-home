import { sql } from "drizzle-orm";
import type { Db } from "./client.js";

export type ValueStatus = "pending" | "approved" | "corrected" | "carried_over";

export type ValueStatusRow = {
	valueId: string;
	field: string;
	status: ValueStatus;
};

const ALL_STATUSES: ValueStatus[] = [
	"pending",
	"approved",
	"corrected",
	"carried_over",
];

/**
 * Status of every value in a version, derived from its latest review (never stored).
 *
 * Why LATERAL instead of a GROUP BY + max(id) self-join: LATERAL lets each value walk
 * the (value_id, id DESC) index and stop at the first row, i.e. one index probe per value.
 */
export async function getValueStatuses(
	db: Db,
	versionId: string,
): Promise<ValueStatusRow[]> {
	const rows = await db.execute<{
		value_id: string;
		field: string;
		status: ValueStatus;
	}>(sql`
		select v.id as value_id, v.field,
			case
				when r.id is null then 'pending'
				when r.source = 'carried_over' then 'carried_over'
				when r.action = 'correct' then 'corrected'
				else 'approved'
			end as status
		from extracted_values v
		left join lateral (
			select id, action, source from reviews
			where value_id = v.id
			order by id desc
			limit 1
		) r on true
		where v.version_id = ${versionId}
		order by v.field
	`);
	return rows.map((r) => ({
		valueId: r.value_id,
		field: r.field,
		status: r.status,
	}));
}

/** Counts per status for a version; every status is present (0 if none). */
export async function getProgress(
	db: Db,
	versionId: string,
): Promise<Record<ValueStatus, number>> {
	const counts = Object.fromEntries(ALL_STATUSES.map((s) => [s, 0])) as Record<
		ValueStatus,
		number
	>;
	for (const { status } of await getValueStatuses(db, versionId))
		counts[status]++;
	return counts;
}
