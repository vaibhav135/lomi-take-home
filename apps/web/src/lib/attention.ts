import type { DocumentSummary, ExtractedValue } from "@lomi/contracts";

/** Pending values need a reviewer (including gaps and values changed by a new version). */
export function needsReview(value: ExtractedValue): boolean {
	return value.status === "pending";
}

/** Split values into what needs review and what is done, keeping document order within each group. */
export function groupValues(values: ExtractedValue[]): {
	needsReview: ExtractedValue[];
	done: ExtractedValue[];
} {
	return {
		needsReview: values.filter(needsReview),
		done: values.filter((v) => !needsReview(v)),
	};
}

/** Lower = needs attention sooner: failed, then values to review, then in progress, then done. */
export function attentionRank(doc: DocumentSummary): number {
	const status = doc.currentVersion.run?.status;
	if (status === "failed") return 0;
	if (status === "extracted" && doc.progress.pending > 0) return 1;
	if (status === "extracting") return 2;
	if (status === "queued") return 3;
	if (status === "cancelled") return 4;
	return 5;
}

export function sortByAttention(docs: DocumentSummary[]): DocumentSummary[] {
	// Array.prototype.sort is stable, so equal ranks keep the API's order (newest first).
	return [...docs].sort((a, b) => attentionRank(a) - attentionRank(b));
}

/** Whether something is still running and the UI should keep polling. */
export function isActive(
	doc: Pick<DocumentSummary, "currentVersion">,
): boolean {
	const status = doc.currentVersion.run?.status;
	return status === "queued" || status === "extracting";
}
