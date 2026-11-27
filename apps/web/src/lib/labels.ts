import type { DocumentType, PendingReason, RunStatus } from "@lomi/contracts";

export const DOCUMENT_TYPE_LABEL: Record<DocumentType, string> = {
	invoice: "Invoice",
	lease: "Lease",
	market_report: "Market report",
};

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
	queued: "Queued",
	extracting: "Extracting",
	extracted: "Extracted",
	failed: "Failed",
	cancelled: "Cancelled",
};

/** Why a value is back for review after a new version, in the reviewer's words. */
export function carryOverLabel(
	reason: PendingReason,
	previousVersion: number,
): string {
	switch (reason) {
		case "value_changed":
			return `Changed since v${previousVersion}`;
		case "evidence_changed":
			return `Same value, different wording since v${previousVersion}`;
		case "ambiguous":
			return (
				"Quote appears more than once, so it can't be matched to v" +
				previousVersion
			);
		case "new":
			return `Found in this version, missing in v${previousVersion}`;
		case "removed":
			return `Found in v${previousVersion}, missing in this version`;
		case "gap":
			return `Missing in v${previousVersion} too`;
		case "unreviewed":
			return `Unchanged, but never reviewed in v${previousVersion}`;
	}
}
