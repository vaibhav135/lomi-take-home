import type { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import type { DocumentType, FieldSpec } from "@lomi/domain";

/** The SDK helper's own schema type, derived rather than re-declared (it comes from a transitive dependency). */
export type OutputSchema = Parameters<typeof jsonSchemaOutputFormat>[0];

/** Stable across every request (no dates, ids or document data), so it can be prompt-cached. */
export const SYSTEM_PROMPT = `You extract fields from the text of a business document. The text was produced by a PDF parser.

For every requested field return:
- found: true if the document states the field, false otherwise.
- value: the field's value in canonical form ("" when not found).
  - date: YYYY-MM-DD
  - money: a decimal with exactly 2 places, no currency symbol or thousands separators (e.g. 5230.29, 1985.00)
  - number: a plain number without units (e.g. 24)
  - percent: percentage points without the % sign (e.g. 4.2 for 4.2%)
  - string: exactly as written in the document (same casing), trimmed
- evidence: the shortest passage that shows the value together with its label or context, copied character for character from the document text. Do not fix spelling, casing, spacing or punctuation. Do not paraphrase or combine passages. "" when not found.
- gap_reason: "" when found; otherwise one sentence on why the field cannot be filled.

Never guess or compute a value the document does not state. A missing field is a gap, not an estimate.`;

export function buildUserPrompt(
	documentType: DocumentType,
	specs: FieldSpec[],
	text: string,
): string {
	const fields = specs.map((s) => `- ${s.field} (${s.type})`).join("\n");
	// Document last: instructions first, then the (variable) data.
	return `Document type: ${documentType}\nFields:\n${fields}\n\n<document>\n${text}\n</document>`;
}

/** One field as the model returns it. Union-free on purpose (see buildOutputSchema). */
export type RawFieldOutput = {
	found: boolean;
	value: string;
	evidence: string;
	gap_reason: string;
};

/**
 * JSON schema for structured outputs: every spec field, each {found, value, evidence, gap_reason}, all required.
 *
 * Why no nullable fields: structured outputs allows at most 16 union-typed parameters per schema, and three
 * nullable strings per field broke at 6 fields (found by the model comparison). A boolean + empty strings has
 * zero unions, so any number of fields fits.
 */
export function buildOutputSchema(specs: FieldSpec[]): OutputSchema {
	const field = {
		type: "object",
		properties: {
			found: { type: "boolean" },
			value: { type: "string" },
			evidence: { type: "string" },
			gap_reason: { type: "string" },
		},
		required: ["found", "value", "evidence", "gap_reason"],
		additionalProperties: false,
	} as const;
	return {
		type: "object",
		properties: Object.fromEntries(specs.map((s) => [s.field, field])),
		required: specs.map((s) => s.field),
		additionalProperties: false,
	};
}
