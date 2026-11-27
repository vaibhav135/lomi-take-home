/** A half-open range [start, end) into the ORIGINAL parsed text (not the normalised one). */
export type Span = { start: number; end: number };

export type EvidenceResult =
	/** One span = normal. Two or more = the quote is ambiguous; the reviewer judges, carry-over treats it as pending. */
	| { found: true; spans: Span[] }
	/** The quote is not in the text: the value becomes a gap with this reason. */
	| { found: false; reason: string };

/** Typographic characters an LLM tends to "tidy" a quote into, mapped back to the ASCII a PDF usually holds. */
const ASCII_EQUIVALENT: Record<string, string> = {
	"‐": "-", // hyphen
	"‑": "-", // non-breaking hyphen
	"‒": "-", // figure dash
	"–": "-", // en dash
	"—": "-", // em dash
	"−": "-", // minus sign
	"“": '"', // left double quote
	"”": '"', // right double quote
	"„": '"', // low double quote
	"‘": "'", // left single quote
	"’": "'", // right single quote / apostrophe
	"‚": "'", // low single quote
};

/**
 * Normalise `text` and remember, for every output character, the index of the
 * original character it came from (`origin[i]`).
 *
 * Why a hand-rolled loop rather than `text.replace(/\s+/g, " ")`: a regex replace
 * throws away the positions, and we need them to turn a match in the normalised
 * text back into a highlightable span in the original text.
 */
function normaliseWithOrigin(
	text: string,
	lowercase: boolean,
): { normalised: string; origin: number[] } {
	const out: string[] = [];
	const origin: number[] = [];
	let pendingSpace = false;

	for (let i = 0; i < text.length; i++) {
		const ch = text[i] as string;
		if (/\s/.test(ch)) {
			// Defer: a whitespace run becomes ONE space, and only if something follows it (trims the end).
			if (out.length > 0) pendingSpace = true;
			continue;
		}
		if (pendingSpace) {
			out.push(" ");
			origin.push(i - 1); // points at the last whitespace char of the run
			pendingSpace = false;
		}
		let mapped = ASCII_EQUIVALENT[ch] ?? ch;
		if (lowercase) {
			const lower = mapped.toLowerCase();
			// A few characters lowercase to 2+ code units (e.g. "İ"); keep those as-is so one output char = one input char.
			if (lower.length === 1) mapped = lower;
		}
		out.push(mapped);
		origin.push(i);
	}
	return { normalised: out.join(""), origin };
}

/**
 * Normalise text for comparison only (never for display or storage):
 * collapse whitespace runs (spaces, tabs, line breaks) to one space, trim,
 * and unify typographic dashes and quotes with their ASCII forms.
 */
export function normaliseText(text: string): string {
	return normaliseWithOrigin(text, false).normalised;
}

/** Find every occurrence of `quote` in `text`, comparing normalised forms case-insensitively; return spans in the original text. */
export function locateEvidence(text: string, quote: string): EvidenceResult {
	const needle = normaliseWithOrigin(quote, true).normalised;
	if (needle.length === 0) return { found: false, reason: "empty quote" };

	const { normalised: haystack, origin } = normaliseWithOrigin(text, true);
	const spans: Span[] = [];
	let from = 0;
	for (;;) {
		const at = haystack.indexOf(needle, from);
		if (at === -1) break;
		const lastChar = origin[at + needle.length - 1] as number;
		spans.push({ start: origin[at] as number, end: lastChar + 1 });
		from = at + needle.length; // non-overlapping: each passage is highlighted once
	}

	if (spans.length === 0) {
		return {
			found: false,
			reason: `quote not found in document text: "${quote.trim()}"`,
		};
	}
	return { found: true, spans };
}
