import type { DocumentSummary, ExtractedValue } from "@lomi/contracts";

export const VALUE_FILTERS = [
	"all",
	"review",
	"reviewed",
	"gaps",
	"changed",
] as const;
export type ValueFilter = (typeof VALUE_FILTERS)[number];

export const DOCUMENT_FILTERS = [
	"all",
	"review",
	"progress",
	"failed",
	"done",
] as const;
export type DocumentFilter = (typeof DOCUMENT_FILTERS)[number];

export function matchesValueFilter(
	value: ExtractedValue,
	filter: ValueFilter,
): boolean {
	switch (filter) {
		case "all":
			return true;
		case "review":
			return value.status === "pending";
		case "reviewed":
			return value.status !== "pending";
		case "gaps":
			return value.value === null; // the document did not state it (a reviewer may have filled it in since)
		case "changed":
			return value.carryOverReason !== null;
	}
}

export function matchesDocumentFilter(
	doc: DocumentSummary,
	filter: DocumentFilter,
): boolean {
	const status = doc.currentVersion.run?.status;
	switch (filter) {
		case "all":
			return true;
		case "review":
			return status === "extracted" && doc.progress.pending > 0;
		case "progress":
			return status === "queued" || status === "extracting";
		case "failed":
			return status === "failed" || status === "cancelled"; // same next step: retry
		case "done":
			return status === "extracted" && doc.progress.pending === 0;
	}
}

export function countBy<T, F extends string>(
	items: T[],
	filters: readonly F[],
	matches: (item: T, filter: F) => boolean,
): Record<F, number> {
	return Object.fromEntries(
		filters.map((f) => [f, items.filter((item) => matches(item, f)).length]),
	) as Record<F, number>;
}

/** Unknown or missing URL values fall back to "all". */
export function parseFilter<F extends string>(
	raw: string | null,
	filters: readonly F[],
): F {
	return (filters as readonly string[]).includes(raw ?? "")
		? (raw as F)
		: (filters[0] as F);
}
