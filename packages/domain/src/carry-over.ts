import { normaliseText } from "./evidence.js";

/** One field of one version, as carry-over sees it. */
export type FieldSnapshot = {
	/** Canonical value, or null for a gap. */
	value: string | null;
	/** The ORIGINAL text each evidence span covers (one per occurrence; empty for a gap). */
	passages: string[];
};

export type PreviousField = FieldSnapshot & { hasReview: boolean };

export type PendingReason =
	| "gap" // gap in both versions
	| "new" // gap → value
	| "removed" // value → gap
	| "value_changed"
	| "ambiguous" // a quote occurs 2+ times: can't confirm it's the same passage
	| "evidence_changed" // same value, different passage
	| "unreviewed"; // unchanged, but there was no review to carry

export type CarryOverDecision =
	| { outcome: "carried" }
	| { outcome: "pending"; reason: PendingReason };

/** Decide whether the previous version's review carries over to this field. Any doubt → pending. */
export function decideCarryOver(
	prev: PreviousField,
	cur: FieldSnapshot,
): CarryOverDecision {
	// Rules are ordered; the first match wins. Mirrors the table in the README.
	if (prev.value === null && cur.value === null) return pending("gap");
	if (prev.value === null) return pending("new");
	if (cur.value === null) return pending("removed");
	if (prev.value !== cur.value) return pending("value_changed");

	const [prevPassage, ...prevOthers] = prev.passages;
	const [curPassage, ...curOthers] = cur.passages;
	if (
		prevPassage === undefined ||
		curPassage === undefined ||
		prevOthers.length > 0 ||
		curOthers.length > 0
	) {
		return pending("ambiguous");
	}
	// Content, not position: inserted lines elsewhere in the document can never cause a false "changed".
	if (normaliseText(prevPassage) !== normaliseText(curPassage))
		return pending("evidence_changed");

	if (!prev.hasReview) return pending("unreviewed");
	return { outcome: "carried" };
}

function pending(reason: PendingReason): CarryOverDecision {
	return { outcome: "pending", reason };
}
