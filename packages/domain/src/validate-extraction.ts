import { locateEvidence, normaliseText, type Span } from "./evidence.js";
import type { FieldSpec } from "./field-specs.js";
import { checkValueFormat, type FieldType } from "./value-format.js";

/** What the LLM returns per field (the structured-output schema). */
export type LlmFieldOutput = {
	value: string | null;
	evidence: string | null;
	gap_reason: string | null;
};

/** A field after our checks: either a value with evidence spans, or a gap with a reason. Ready to insert. */
export type ValidatedField = {
	field: string;
	fieldType: FieldType;
	value: string | null;
	gapReason: string | null;
	/** The LLM's quote as given (kept for debugging even when it failed). */
	evidenceQuote: string | null;
	evidenceSpans: Span[];
};

/** Turn raw LLM output into validated fields: verbatim evidence + canonical format, or a gap with a reason. */
export function validateExtraction(
	text: string,
	specs: FieldSpec[],
	output: Record<string, LlmFieldOutput | undefined>,
): ValidatedField[] {
	// Iterate the spec, not the output: fields the model invents are ignored, fields it drops become gaps.
	return specs.map((spec) => validateField(text, spec, output[spec.field]));
}

function validateField(
	text: string,
	spec: FieldSpec,
	out: LlmFieldOutput | undefined,
): ValidatedField {
	const base = {
		field: spec.field,
		fieldType: spec.type,
		evidenceQuote: out?.evidence ?? null,
	};
	const gap = (reason: string): ValidatedField => ({
		...base,
		value: null,
		gapReason: reason,
		evidenceSpans: [],
	});

	if (!out) return gap("field missing from model output");
	if (out.value === null)
		return gap(out.gap_reason?.trim() || "not found in document");

	const value =
		spec.type === "string" ? normaliseText(out.value) : out.value.trim();
	if (!out.evidence?.trim())
		return gap(`no evidence quote provided for "${value}"`);

	// Evidence first: a hallucinated quote is the more important failure to report.
	const evidence = locateEvidence(text, out.evidence);
	if (!evidence.found) return gap(evidence.reason);

	const format = checkValueFormat(spec.type, value);
	if (!format.ok) return gap(`model returned "${value}", ${format.reason}`);

	return { ...base, value, gapReason: null, evidenceSpans: evidence.spans };
}
