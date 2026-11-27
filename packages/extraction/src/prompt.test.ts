import { FIELD_SPECS } from "@lomi/domain";
import { describe, expect, it } from "vitest";
import { buildOutputSchema, buildUserPrompt, SYSTEM_PROMPT } from "./prompt.js";

describe("prompt", () => {
	it("states the rules the validator enforces: verbatim evidence, canonical formats, gaps over guesses", () => {
		expect(SYSTEM_PROMPT).toMatch(/character for character/i);
		expect(SYSTEM_PROMPT).toContain("YYYY-MM-DD");
		expect(SYSTEM_PROMPT).toMatch(/exactly 2 (decimal )?places/i);
		expect(SYSTEM_PROMPT).toMatch(/never guess/i);
	});

	it("lists every field with its type and includes the document text unchanged", () => {
		const text = "Invoice Number: INV-1\n  Due Date: 2025-10-14";
		const prompt = buildUserPrompt("invoice", FIELD_SPECS.invoice, text);
		for (const { field, type } of FIELD_SPECS.invoice)
			expect(prompt).toContain(`${field} (${type})`);
		expect(prompt).toContain(text);
	});

	it("builds a strict schema: every field required, each {found, value, evidence, gap_reason}", () => {
		const schema = buildOutputSchema(FIELD_SPECS.lease) as unknown as {
			properties: Record<
				string,
				{
					properties: Record<string, { type: string }>;
					required: string[];
					additionalProperties: boolean;
				}
			>;
			required: string[];
			additionalProperties: boolean;
		};
		expect(schema.required).toEqual(FIELD_SPECS.lease.map((s) => s.field));
		expect(schema.additionalProperties).toBe(false);
		const field = schema.properties.monthly_rent;
		expect(field?.required).toEqual([
			"found",
			"value",
			"evidence",
			"gap_reason",
		]);
		expect(field?.properties.found?.type).toBe("boolean");
		expect(field?.additionalProperties).toBe(false);
	});

	it("uses no union types, so any number of fields fits the 16-union limit of structured outputs", () => {
		const many = Array.from({ length: 40 }, (_, i) => ({
			field: `f${i}`,
			type: "string" as const,
		}));
		const json = JSON.stringify(buildOutputSchema(many));
		expect(json).not.toContain("anyOf");
		expect(json).not.toMatch(/"type":\[/);
	});

	it("uses no JSON-schema keywords that structured outputs rejects", () => {
		const json = JSON.stringify(buildOutputSchema(FIELD_SPECS.market_report));
		for (const keyword of [
			"oneOf",
			"minLength",
			"maxLength",
			"minimum",
			"maximum",
			'"not"',
		]) {
			expect(json).not.toContain(keyword);
		}
	});
});
