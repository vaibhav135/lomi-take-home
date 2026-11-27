import type * as C from "@lomi/contracts";
import {
	type Db,
	documents,
	documentVersions,
	extractedValues,
	extractionRuns,
	getProgress,
	getValueStatuses,
	reviews,
} from "@lomi/db";
import { FIELD_SPECS, isDocumentType } from "@lomi/domain";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { notFound } from "./http-error.js";

const iso = (d: Date | string | null) =>
	d === null ? null : new Date(d).toISOString();

type RunRow = typeof extractionRuns.$inferSelect;
type ReviewRow = typeof reviews.$inferSelect;

function toRunInfo(run: RunRow | undefined): C.RunInfo | null {
	if (!run) return null;
	return {
		status: run.status,
		attemptsMade: run.attemptsMade,
		error: run.error,
		model: run.model,
		inputTokens: run.inputTokens,
		outputTokens: run.outputTokens,
		createdAt: iso(run.createdAt) as string,
		finishedAt: iso(run.finishedAt),
	};
}

function toReview(review: ReviewRow | undefined): C.Review | null {
	if (!review) return null;
	return {
		action: review.action,
		correctedValue: review.correctedValue,
		note: review.note,
		source: review.source,
		createdAt: iso(review.createdAt) as string,
	};
}

/** Latest run per version (a retry adds a newer run to the same version). */
async function latestRuns(
	db: Db,
	versionIds: string[],
): Promise<Map<string, RunRow>> {
	if (versionIds.length === 0) return new Map();
	const rows = await db
		.selectDistinctOn([extractionRuns.versionId])
		.from(extractionRuns)
		.where(inArray(extractionRuns.versionId, versionIds))
		.orderBy(extractionRuns.versionId, desc(extractionRuns.createdAt));
	return new Map(rows.map((r) => [r.versionId, r]));
}

async function latestReviews(
	db: Db,
	valueIds: string[],
): Promise<Map<string, ReviewRow>> {
	if (valueIds.length === 0) return new Map();
	const rows = await db
		.selectDistinctOn([reviews.valueId])
		.from(reviews)
		.where(inArray(reviews.valueId, valueIds))
		.orderBy(reviews.valueId, desc(reviews.id));
	return new Map(rows.map((r) => [r.valueId, r]));
}

async function loadDocument(db: Db, id: string) {
	const [doc] = await db.select().from(documents).where(eq(documents.id, id));
	if (!doc || !isDocumentType(doc.type)) throw notFound(`document ${id}`);
	const versions = await db
		.select({
			id: documentVersions.id,
			versionNo: documentVersions.versionNo,
			createdAt: documentVersions.createdAt,
		})
		.from(documentVersions)
		.where(eq(documentVersions.documentId, id))
		.orderBy(asc(documentVersions.versionNo));
	const runs = await latestRuns(
		db,
		versions.map((v) => v.id),
	);
	const summaries = versions.map((v) => ({
		id: v.id,
		summary: {
			versionNo: v.versionNo,
			createdAt: iso(v.createdAt) as string,
			run: toRunInfo(runs.get(v.id)),
		},
	}));
	const current = summaries.at(-1);
	if (!current) throw notFound(`versions of document ${id}`);
	return { doc: { ...doc, type: doc.type }, versions: summaries, current };
}

export async function getDocumentSummary(
	db: Db,
	id: string,
): Promise<C.DocumentSummary> {
	const { doc, current } = await loadDocument(db, id);
	return {
		id: doc.id,
		type: doc.type,
		title: doc.title,
		createdAt: iso(doc.createdAt) as string,
		currentVersion: current.summary,
		progress: await getProgress(db, current.id),
	};
}

/** One query per document: fine for a review queue; a single aggregate query would replace it at scale. */
export async function listDocuments(db: Db): Promise<C.DocumentSummary[]> {
	const ids = await db
		.select({ id: documents.id })
		.from(documents)
		.orderBy(desc(documents.createdAt), asc(documents.id));
	return Promise.all(ids.map(({ id }) => getDocumentSummary(db, id)));
}

export async function getDocumentDetail(
	db: Db,
	id: string,
	versionNo?: number,
): Promise<C.DocumentDetail> {
	const { doc, versions, current } = await loadDocument(db, id);
	const shown =
		versionNo === undefined
			? current
			: versions.find((v) => v.summary.versionNo === versionNo);
	if (!shown) throw notFound(`version ${versionNo} of document ${id}`);

	const [text] = await db
		.select({ parsedText: documentVersions.parsedText })
		.from(documentVersions)
		.where(eq(documentVersions.id, shown.id));
	return {
		id: doc.id,
		type: doc.type,
		title: doc.title,
		createdAt: iso(doc.createdAt) as string,
		currentVersion: current.summary,
		progress: await getProgress(db, current.id),
		versions: versions.map((v) => v.summary),
		version: {
			...shown.summary,
			parsedText: text?.parsedText ?? null,
			values: await getValueViews(db, shown.id, doc.type),
			progress: await getProgress(db, shown.id),
		},
	};
}

/** Every value of a version, in field-spec order, with status, latest review and the previous version's value. */
export async function getValueViews(
	db: Db,
	versionId: string,
	type: C.DocumentType,
): Promise<C.ExtractedValue[]> {
	const values = await db
		.select()
		.from(extractedValues)
		.where(eq(extractedValues.versionId, versionId));
	const statuses = new Map(
		(await getValueStatuses(db, versionId)).map((s) => [s.valueId, s.status]),
	);

	const previousIds = values.flatMap((v) =>
		v.previousValueId ? [v.previousValueId] : [],
	);
	const previousValues = previousIds.length
		? await db
				.select({
					id: extractedValues.id,
					value: extractedValues.value,
					evidenceQuote: extractedValues.evidenceQuote,
					versionNo: documentVersions.versionNo,
				})
				.from(extractedValues)
				.innerJoin(
					documentVersions,
					eq(documentVersions.id, extractedValues.versionId),
				)
				.where(inArray(extractedValues.id, previousIds))
		: [];
	const previousById = new Map(previousValues.map((p) => [p.id, p]));
	const reviewsByValue = await latestReviews(db, [
		...values.map((v) => v.id),
		...previousIds,
	]);

	const order = new Map(FIELD_SPECS[type].map((s, i) => [s.field, i]));
	return values
		.sort((a, b) => (order.get(a.field) ?? 99) - (order.get(b.field) ?? 99))
		.map((v) => {
			const review = reviewsByValue.get(v.id);
			const previous = v.previousValueId
				? previousById.get(v.previousValueId)
				: undefined;
			return {
				id: v.id,
				field: v.field,
				fieldType: v.fieldType,
				value: v.value,
				gapReason: v.gapReason,
				evidenceQuote: v.evidenceQuote,
				evidenceSpans: v.evidenceSpans,
				status: statuses.get(v.id) ?? "pending",
				review: toReview(review),
				effectiveValue:
					review?.action === "correct" ? review.correctedValue : v.value,
				carryOverReason: v.carryOverReason as C.PendingReason | null,
				previous: previous
					? {
							versionNo: previous.versionNo,
							value: previous.value,
							evidenceQuote: previous.evidenceQuote,
							review: toReview(reviewsByValue.get(previous.id)),
						}
					: null,
			};
		});
}
