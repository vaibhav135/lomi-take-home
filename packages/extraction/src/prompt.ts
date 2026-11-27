import type { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import type { DocumentType, FieldSpec } from "@lomi/domain";

/** The SDK helper's own schema type, derived rather than re-declared (it comes from a transitive dependency). */
export type OutputSchema = Parameters<typeof jsonSchemaOutputFormat>[0];

/** Stable across every request (no dates, ids or document data), so it can be prompt-cached. */
export const SYSTEM_PROMPT = `You extract fields from the text of a business document. The text was produced by a PDF parser.

For every requested field return:
- value: the field's value in canonical form, or null if the document does not state it.
  - date: YYYY-MM-DD
  - money: a decimal with exactly 2 places, no currency symbol or thousands separators (e.g. 5230.29, 1985.00)
  - number: a plain number without units (e.g. 24)
  - percent: percentage points without the % sign (e.g. 4.2 for 4.2%)
  - string: exactly as written in the document (same casing), trimmed
- evidence: the shortest passage that shows the value together with its label or context, copied character for character from the document text. Do not fix spelling, casing, spacing or punctuation. Do not paraphrase or combine passages. null when value is null.
- gap_reason: null when the value is found; otherwise one sentence on why the field cannot be filled.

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

/** JSON schema for structured outputs: every spec field, each {value, evidence, gap_reason}, all required. */
export function buildOutputSchema(specs: FieldSpec[]): OutputSchema {
	// anyOf [string, null] rather than type: ["string","null"]: the form structured outputs documents.
	const nullableString = {
		anyOf: [{ type: "string" }, { type: "null" }],
	} as const;
	const field = {
		type: "object",
		properties: {
			value: nullableString,
			evidence: nullableString,
			gap_reason: nullableString,
		},
		required: ["value", "evidence", "gap_reason"],
		additionalProperties: false,
	} as const;
	return {
		type: "object",
		properties: Object.fromEntries(specs.map((s) => [s.field, field])),
		required: specs.map((s) => s.field),
		additionalProperties: false,
	};
}
