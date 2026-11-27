import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	bigint,
	check,
	customType,
	foreignKey,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	text,
	timestamp,
	unique,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
	dataType: () => "bytea",
});
const createdAt = () =>
	timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const runStatus = pgEnum("run_status", [
	"queued",
	"extracting",
	"extracted",
	"failed",
	"cancelled",
]);
export const fieldType = pgEnum("field_type", [
	"string",
	"date",
	"money",
	"number",
	"percent",
]);
export const reviewAction = pgEnum("review_action", ["approve", "correct"]);
export const reviewSource = pgEnum("review_source", ["human", "carried_over"]);

export const documents = pgTable("documents", {
	/** Text, so seeded fixtures keep their manifest ids (e.g. "doc-invoice-001"). */
	id: text("id").primaryKey(),
	type: text("type").notNull(),
	title: text("title").notNull(),
	createdAt: createdAt(),
});

export const documentVersions = pgTable(
	"document_versions",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		documentId: text("document_id")
			.notNull()
			.references(() => documents.id),
		versionNo: integer("version_no").notNull(),
		fileSha256: text("file_sha256").notNull(),
		pdf: bytea("pdf").notNull(),
		/** Null until the worker parses it; written once, never changed (versions are immutable). */
		parsedText: text("parsed_text"),
		parser: text("parser"),
		createdAt: createdAt(),
	},
	(t) => [
		unique("document_versions_document_version_no").on(
			t.documentId,
			t.versionNo,
		),
		// Target for the composite FK below; lets runs copy document_id safely.
		unique("document_versions_id_document").on(t.id, t.documentId),
	],
);

export const extractionRuns = pgTable(
	"extraction_runs",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		versionId: uuid("version_id").notNull(),
		/** Copied from the version so the "one active run per document" index can see it. */
		documentId: text("document_id").notNull(),
		status: runStatus("status").notNull().default("queued"),
		/** Display only ("attempt 2/3"); BullMQ owns retries. */
		attemptsMade: integer("attempts_made").notNull().default(0),
		error: text("error"),
		model: text("model"),
		prompt: text("prompt"),
		rawResponse: jsonb("raw_response"),
		/** Reported by the LLM API; null until the model answered. Queryable for cost and capacity planning. */
		inputTokens: integer("input_tokens"),
		outputTokens: integer("output_tokens"),
		createdAt: createdAt(),
		startedAt: timestamp("started_at", { withTimezone: true }),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
	},
	(t) => [
		// The copied document_id must belong to the version: a composite FK guarantees it.
		foreignKey({
			name: "extraction_runs_version_document_fk",
			columns: [t.versionId, t.documentId],
			foreignColumns: [documentVersions.id, documentVersions.documentId],
		}),
		// The 409 rule, enforced by Postgres: concurrent uploads cannot both start a run.
		uniqueIndex("one_active_run_per_document")
			.on(t.documentId)
			.where(sql`${t.status} in ('queued', 'extracting')`),
		index("extraction_runs_status").on(t.status), // reconciler scans active runs
	],
);

export type EvidenceSpan = { start: number; end: number };

export const extractedValues = pgTable(
	"extracted_values",
	{
		id: uuid("id").primaryKey().defaultRandom(),
		versionId: uuid("version_id")
			.notNull()
			.references(() => documentVersions.id),
		runId: uuid("run_id")
			.notNull()
			.references(() => extractionRuns.id),
		field: text("field").notNull(),
		fieldType: fieldType("field_type").notNull(),
		/** Canonical value (see domain checkValueFormat); null = gap. */
		value: text("value"),
		gapReason: text("gap_reason"),
		/** The LLM's quote, verbatim, for debugging; spans point into the version's parsed_text. */
		evidenceQuote: text("evidence_quote"),
		evidenceSpans: jsonb("evidence_spans")
			.$type<EvidenceSpan[]>()
			.notNull()
			.default([]),
		/** Same field on the previous extracted version (null on the first). */
		previousValueId: uuid("previous_value_id").references(
			(): AnyPgColumn => extractedValues.id,
		),
		/** Why this value needs re-review after a new version (domain PendingReason); null if carried or first version. */
		carryOverReason: text("carry_over_reason"),
		createdAt: createdAt(),
	},
	(t) => [
		// Re-running extraction for a version can never duplicate values.
		unique("extracted_values_version_field").on(t.versionId, t.field),
		check(
			"gap_has_reason",
			sql`(${t.value} is null) = (${t.gapReason} is not null)`,
		),
	],
);

export const reviews = pgTable(
	"reviews",
	{
		/** Identity, not uuid: append-only log, so "latest review" = highest id, with no timestamp ties. */
		id: bigint("id", { mode: "number" })
			.primaryKey()
			.generatedAlwaysAsIdentity(),
		valueId: uuid("value_id")
			.notNull()
			.references(() => extractedValues.id),
		action: reviewAction("action").notNull(),
		correctedValue: text("corrected_value"),
		note: text("note"),
		source: reviewSource("source").notNull().default("human"),
		carriedFromReviewId: bigint("carried_from_review_id", {
			mode: "number",
		}).references((): AnyPgColumn => reviews.id),
		createdAt: createdAt(),
	},
	(t) => [
		check(
			"correction_has_value",
			sql`(${t.action} = 'correct') = (${t.correctedValue} is not null)`,
		),
		index("reviews_latest_per_value").on(t.valueId, t.id.desc()),
	],
);
