import { z } from "zod";

// Shared by the API (validation + response serialization) and the web app (types). No server code here.

export const DocumentType = z.enum(["invoice", "lease", "market_report"]);
export const FieldType = z.enum([
	"string",
	"date",
	"money",
	"number",
	"percent",
]);
export const RunStatus = z.enum([
	"queued",
	"extracting",
	"extracted",
	"failed",
	"cancelled",
]);
export const ValueStatus = z.enum([
	"pending",
	"approved",
	"corrected",
	"carried_over",
]);
/** Why a value needs re-review after a new version (mirrors the domain's PendingReason). */
export const PendingReason = z.enum([
	"gap",
	"new",
	"removed",
	"value_changed",
	"ambiguous",
	"evidence_changed",
	"unreviewed",
]);

export const Progress = z.object({
	pending: z.number().int(),
	approved: z.number().int(),
	corrected: z.number().int(),
	carried_over: z.number().int(),
});

export const Span = z.object({
	start: z.number().int(),
	end: z.number().int(),
});

export const Review = z.object({
	action: z.enum(["approve", "correct"]),
	correctedValue: z.string().nullable(),
	note: z.string().nullable(),
	source: z.enum(["human", "carried_over"]),
	createdAt: z.string(),
});

export const ExtractedValue = z.object({
	id: z.string(),
	field: z.string(),
	fieldType: FieldType,
	/** The LLM's canonical value; null = gap. Never overwritten: corrections live in `review`. */
	value: z.string().nullable(),
	gapReason: z.string().nullable(),
	evidenceQuote: z.string().nullable(),
	/** Offsets into the version's `parsedText`; 2+ spans = ambiguous quote. */
	evidenceSpans: z.array(Span),
	status: ValueStatus,
	review: Review.nullable(),
	/** What the reviewer should treat as the value: the correction if any, else the extracted value. */
	effectiveValue: z.string().nullable(),
	/** Set on versions after the first: why this value needs re-review (null if carried over or new document). */
	carryOverReason: PendingReason.nullable(),
	previous: z
		.object({
			versionNo: z.number().int(),
			value: z.string().nullable(),
			evidenceQuote: z.string().nullable(),
			review: Review.nullable(),
		})
		.nullable(),
});

export const RunInfo = z.object({
	status: RunStatus,
	attemptsMade: z.number().int(),
	error: z.string().nullable(),
	model: z.string().nullable(),
	inputTokens: z.number().int().nullable(),
	outputTokens: z.number().int().nullable(),
	createdAt: z.string(),
	finishedAt: z.string().nullable(),
});

export const VersionSummary = z.object({
	versionNo: z.number().int(),
	createdAt: z.string(),
	run: RunInfo.nullable(),
});

export const VersionDetail = VersionSummary.extend({
	/** Null until the worker has parsed the PDF. */
	parsedText: z.string().nullable(),
	values: z.array(ExtractedValue),
	progress: Progress,
});

export const DocumentSummary = z.object({
	id: z.string(),
	type: DocumentType,
	title: z.string(),
	createdAt: z.string(),
	currentVersion: VersionSummary,
	progress: Progress,
});

export const DocumentDetail = DocumentSummary.extend({
	versions: z.array(VersionSummary),
	/** The version being shown: the current one, or the one asked for. */
	version: VersionDetail,
});

export const ReviewRequest = z.discriminatedUnion("action", [
	z.object({ action: z.literal("approve") }),
	z.object({
		action: z.literal("correct"),
		value: z.string().trim().min(1),
		note: z.string().trim().optional(),
	}),
]);

export const QueueHealth = z.object({
	/** The source of truth: what users see. */
	postgres: z.object({
		runs: z.object({
			queued: z.number().int(),
			extracting: z.number().int(),
			extracted: z.number().int(),
			failed: z.number().int(),
			cancelled: z.number().int(),
		}),
		/** The number to alert on: how long the oldest waiting document has waited (null if none). */
		oldestQueuedAgeSeconds: z.number().nullable(),
		extractedLastHour: z.number().int(),
		tokensLast24h: z.object({
			input: z.number().int(),
			output: z.number().int(),
		}),
	}),
	/** The queue's own view, to compare with Postgres; may be unavailable without the endpoint failing. */
	redis: z.union([
		z.object({
			available: z.literal(true),
			waiting: z.number().int(),
			active: z.number().int(),
			delayed: z.number().int(),
			failed: z.number().int(),
		}),
		z.object({ available: z.literal(false), error: z.string() }),
	]),
});

export const ApiError = z
	.object({ error: z.string(), message: z.string() })
	.catchall(z.unknown());

export type DocumentType = z.infer<typeof DocumentType>;
export type FieldType = z.infer<typeof FieldType>;
export type RunStatus = z.infer<typeof RunStatus>;
export type ValueStatus = z.infer<typeof ValueStatus>;
export type PendingReason = z.infer<typeof PendingReason>;
export type Progress = z.infer<typeof Progress>;
export type Review = z.infer<typeof Review>;
export type ExtractedValue = z.infer<typeof ExtractedValue>;
export type RunInfo = z.infer<typeof RunInfo>;
export type VersionSummary = z.infer<typeof VersionSummary>;
export type VersionDetail = z.infer<typeof VersionDetail>;
export type DocumentSummary = z.infer<typeof DocumentSummary>;
export type DocumentDetail = z.infer<typeof DocumentDetail>;
export type ReviewRequest = z.infer<typeof ReviewRequest>;
export type ApiError = z.infer<typeof ApiError>;
export type QueueHealth = z.infer<typeof QueueHealth>;
