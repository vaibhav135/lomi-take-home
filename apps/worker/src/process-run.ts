import {
	type Db,
	documents,
	documentVersions,
	extractedValues,
	extractionRuns,
	reviews,
} from "@lomi/db";
import {
	decideCarryOver,
	FIELD_SPECS,
	type FieldSnapshot,
	isDocumentType,
	type PendingReason,
	type ValidatedField,
	validateExtraction,
} from "@lomi/domain";
import { ExtractionFailure, type Extractor, parsePdf } from "@lomi/extraction";
import { and, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";

export type WorkerDeps = { db: Db; extractor: Extractor };

export type ProcessOutcome =
	| { outcome: "extracted"; valueCount: number }
	/** Nothing to do: the run was cancelled, already finished, or claimed by someone else. */
	| { outcome: "skipped"; reason: string };

const ACTIVE = ["queued", "extracting"] as const;

/**
 * Run one extraction end to end: claim → parse (once per version) → LLM → validate →
 * carry-over → one transaction that commits only if this run is still active.
 * Throws on failure; marking the run `failed` is the job handler's decision (it knows the attempt count).
 */
export async function processRun(
	{ db, extractor }: WorkerDeps,
	runId: string,
	attempt = 1,
): Promise<ProcessOutcome> {
	// 1. Claim. Accepts 'extracting' too: a BullMQ retry finds the run still extracting from the last attempt.
	const [run] = await db
		.update(extractionRuns)
		.set({
			status: "extracting",
			attemptsMade: attempt,
			startedAt: sql`coalesce(${extractionRuns.startedAt}, now())`,
		})
		.where(
			and(
				eq(extractionRuns.id, runId),
				inArray(extractionRuns.status, [...ACTIVE]),
			),
		)
		.returning({
			versionId: extractionRuns.versionId,
			documentId: extractionRuns.documentId,
		});
	if (!run)
		return { outcome: "skipped", reason: "run is not queued or extracting" };

	// 2. Load the version and parse it once; versions are immutable, so parsed_text is written exactly once.
	const [version] = await db
		.select({
			versionNo: documentVersions.versionNo,
			pdf: documentVersions.pdf,
			parsedText: documentVersions.parsedText,
			documentType: documents.type,
		})
		.from(documentVersions)
		.innerJoin(documents, eq(documents.id, documentVersions.documentId))
		.where(eq(documentVersions.id, run.versionId));
	if (!version)
		throw new ExtractionFailure(`version ${run.versionId} not found`, false);
	if (!isDocumentType(version.documentType)) {
		throw new ExtractionFailure(
			`unsupported document type "${version.documentType}"`,
			false,
		);
	}
	const text =
		version.parsedText ?? (await parseOnce(db, run.versionId, version.pdf));

	// 3. LLM, then keep the prompt and raw response right away (debuggable even if the commit fails).
	const result = await extractor.extract({
		documentType: version.documentType,
		text,
	});
	await db
		.update(extractionRuns)
		.set({
			model: result.model,
			prompt: result.prompt,
			rawResponse: result.rawResponse,
			inputTokens: result.usage.inputTokens,
			outputTokens: result.usage.outputTokens,
		})
		.where(
			and(
				eq(extractionRuns.id, runId),
				eq(extractionRuns.status, "extracting"),
			),
		);

	// 4. Validate (verbatim evidence, canonical formats) and compare with the previous extracted version.
	const fields = validateExtraction(
		text,
		FIELD_SPECS[version.documentType],
		result.output,
	);
	const carry = await planCarryOver(
		db,
		run.documentId,
		version.versionNo,
		text,
		fields,
	);

	// 5. Commit only if we still own the run (not cancelled meanwhile, not finished by a duplicate worker).
	return db.transaction(async (tx) => {
		const [current] = await tx
			.select({ status: extractionRuns.status })
			.from(extractionRuns)
			.where(eq(extractionRuns.id, runId))
			.for("update");
		if (current?.status !== "extracting") {
			return {
				outcome: "skipped",
				reason: `run became ${current?.status} while extracting`,
			} as const;
		}

		const inserted = await tx
			.insert(extractedValues)
			.values(
				fields.map((f) => ({
					versionId: run.versionId,
					runId,
					field: f.field,
					fieldType: f.fieldType,
					value: f.value,
					gapReason: f.gapReason,
					evidenceQuote: f.evidenceQuote,
					evidenceSpans: f.evidenceSpans,
					previousValueId: carry.get(f.field)?.previousValueId ?? null,
					carryOverReason: carry.get(f.field)?.pendingReason ?? null,
				})),
			)
			.onConflictDoNothing() // UNIQUE(version_id, field): a second run for this version can never duplicate
			.returning({ id: extractedValues.id, field: extractedValues.field });

		const carried = inserted.flatMap(({ id, field }) => {
			const review = carry.get(field)?.carriedReview;
			return review
				? [{ ...review, valueId: id, source: "carried_over" as const }]
				: [];
		});
		if (carried.length > 0) await tx.insert(reviews).values(carried);

		await tx
			.update(extractionRuns)
			.set({ status: "extracted", error: null, finishedAt: sql`now()` })
			.where(eq(extractionRuns.id, runId));
		return { outcome: "extracted", valueCount: inserted.length } as const;
	});
}

async function parseOnce(
	db: Db,
	versionId: string,
	pdf: Buffer,
): Promise<string> {
	const { text, parser } = await parsePdf(pdf);
	await db
		.update(documentVersions)
		.set({ parsedText: text, parser })
		.where(
			and(
				eq(documentVersions.id, versionId),
				isNull(documentVersions.parsedText),
			),
		);
	return text; // parsing is deterministic, so a concurrent writer stored the same text
}

type CarryPlan = {
	previousValueId: string;
	pendingReason: PendingReason | null;
	carriedReview: {
		action: "approve" | "correct";
		correctedValue: string | null;
		note: string | null;
		carriedFromReviewId: number;
	} | null;
};

/** Per field: link to the previous version's value and decide whether its latest review carries over. */
async function planCarryOver(
	db: Db,
	documentId: string,
	versionNo: number,
	text: string,
	fields: ValidatedField[],
): Promise<Map<string, CarryPlan>> {
	const plan = new Map<string, CarryPlan>();

	// The latest earlier version whose extraction finished; failed/cancelled versions have nothing to compare.
	const [previous] = await db
		.select({
			id: documentVersions.id,
			parsedText: documentVersions.parsedText,
		})
		.from(documentVersions)
		.innerJoin(
			extractionRuns,
			eq(extractionRuns.versionId, documentVersions.id),
		)
		.where(
			and(
				eq(documentVersions.documentId, documentId),
				lt(documentVersions.versionNo, versionNo),
				eq(extractionRuns.status, "extracted"),
			),
		)
		.orderBy(desc(documentVersions.versionNo))
		.limit(1);
	if (!previous?.parsedText) return plan;
	const previousText = previous.parsedText;

	const prevValues = await db
		.select()
		.from(extractedValues)
		.where(eq(extractedValues.versionId, previous.id));
	const latestReviews = prevValues.length
		? await db
				.selectDistinctOn([reviews.valueId])
				.from(reviews)
				.where(
					inArray(
						reviews.valueId,
						prevValues.map((v) => v.id),
					),
				)
				.orderBy(reviews.valueId, desc(reviews.id))
		: [];
	const reviewByValue = new Map(latestReviews.map((r) => [r.valueId, r]));

	const passages = (source: string, spans: { start: number; end: number }[]) =>
		spans.map((s) => source.slice(s.start, s.end));

	for (const field of fields) {
		const prev = prevValues.find((v) => v.field === field.field);
		if (!prev) continue;
		const review = reviewByValue.get(prev.id);
		const cur: FieldSnapshot = {
			value: field.value,
			passages: passages(text, field.evidenceSpans),
		};
		const decision = decideCarryOver(
			{
				value: prev.value,
				passages: passages(previousText, prev.evidenceSpans),
				hasReview: Boolean(review),
			},
			cur,
		);
		plan.set(field.field, {
			previousValueId: prev.id,
			pendingReason: decision.outcome === "pending" ? decision.reason : null,
			carriedReview:
				decision.outcome === "carried" && review
					? {
							action: review.action,
							correctedValue: review.correctedValue,
							note: review.note,
							carriedFromReviewId: review.id,
						}
					: null,
		});
	}
	return plan;
}

/** Make a failure visible: only an active run can become failed (never overwrite cancelled/extracted). */
export async function markRunFailed(
	db: Db,
	runId: string,
	error: string,
): Promise<void> {
	await db
		.update(extractionRuns)
		.set({ status: "failed", error, finishedAt: sql`now()` })
		.where(
			and(
				eq(extractionRuns.id, runId),
				inArray(extractionRuns.status, [...ACTIVE]),
			),
		);
}
