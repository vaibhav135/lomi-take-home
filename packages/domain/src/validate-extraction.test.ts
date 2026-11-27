import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FIELD_SPECS } from "./field-specs.js";
import {
	type LlmFieldOutput,
	validateExtraction,
} from "./validate-extraction.js";

const TEXT = readFileSync(
	new URL("./__fixtures__/invoice-001.v1.txt", import.meta.url),
	"utf8",
);
const SPECS = FIELD_SPECS.invoice;

const found = (value: string, evidence: string): LlmFieldOutput => ({
	value,
	evidence,
	gap_reason: null,
});
const GOOD: Record<string, LlmFieldOutput> = {
	invoice_number: found("INV-2025-0847", "Invoice Number: INV-2025-0847"),
	issue_date: found("2025-09-14", "Issue Date: 2025-09-14"),
	due_date: found("2025-10-14", "Due Date: 2025-10-14"),
	vendor_name: found(
		"MERIDIAN OFFICE SUPPLIES LLC",
		"MERIDIAN OFFICE SUPPLIES LLC",
	),
	total_amount: found("5230.29", "Total Due: $5,230.29"),
};

function byField(output: Record<string, LlmFieldOutput | undefined>) {
	return Object.fromEntries(
		validateExtraction(TEXT, SPECS, output).map((f) => [f.field, f]),
	);
}

describe("validateExtraction", () => {
	it("keeps verified values with spans into the original text, one row per spec in spec order", () => {
		const rows = validateExtraction(TEXT, SPECS, GOOD);
		expect(rows.map((r) => r.field)).toEqual(SPECS.map((s) => s.field));
		const total = rows.find((r) => r.field === "total_amount");
		expect(total).toMatchObject({
			value: "5230.29",
			gapReason: null,
			fieldType: "money",
		});
		const span = total?.evidenceSpans[0];
		expect(span && TEXT.slice(span.start, span.end)).toBe(
			"Total Due: $5,230.29",
		);
	});

	it("turns a hallucinated quote into a gap, keeping the quote for debugging", () => {
		const f = byField({
			...GOOD,
			total_amount: found("6000.00", "Total Due: $6,000.00"),
		}).total_amount;
		expect(f).toMatchObject({
			value: null,
			evidenceQuote: "Total Due: $6,000.00",
			evidenceSpans: [],
		});
		expect(f?.gapReason).toMatch(/not found/i);
	});

	it("turns a non-canonical value into a gap that names the rejected value", () => {
		const f = byField({
			...GOOD,
			due_date: found("Oct 14, 2025", "Due Date: 2025-10-14"),
		}).due_date;
		expect(f?.value).toBeNull();
		expect(f?.gapReason).toContain("Oct 14, 2025");
		expect(f?.gapReason).toContain("date:");
	});

	it("turns a value without evidence into a gap", () => {
		const f = byField({
			...GOOD,
			vendor_name: {
				value: "MERIDIAN OFFICE SUPPLIES LLC",
				evidence: null,
				gap_reason: null,
			},
		}).vendor_name;
		expect(f).toMatchObject({
			value: null,
			gapReason: expect.stringMatching(/no evidence/i),
		});
	});

	it("keeps the model's own gap reason when it reports a gap", () => {
		const f = byField({
			...GOOD,
			due_date: {
				value: null,
				evidence: null,
				gap_reason: "No due date is stated.",
			},
		}).due_date;
		expect(f).toMatchObject({
			value: null,
			gapReason: "No due date is stated.",
			evidenceSpans: [],
		});
	});

	it("gives a gap a default reason when the model omits one", () => {
		const f = byField({
			...GOOD,
			due_date: { value: null, evidence: null, gap_reason: null },
		}).due_date;
		expect(f?.gapReason).toMatch(/not found/i);
	});

	it("makes a field the model left out entirely a gap", () => {
		const { due_date: _omitted, ...rest } = GOOD;
		expect(byField(rest).due_date?.gapReason).toMatch(
			/missing from model output/i,
		);
	});

	it("ignores fields the model invented that are not in the spec", () => {
		const rows = validateExtraction(TEXT, SPECS, {
			...GOOD,
			po_number: found("PO-1", "PO-1"),
		});
		expect(rows.map((r) => r.field)).not.toContain("po_number");
	});

	it("trims and collapses whitespace in string values before storing", () => {
		const f = byField({
			...GOOD,
			vendor_name: found(
				"  MERIDIAN  OFFICE SUPPLIES LLC ",
				"MERIDIAN OFFICE SUPPLIES LLC",
			),
		}).vendor_name;
		expect(f?.value).toBe("MERIDIAN OFFICE SUPPLIES LLC");
	});

	it("keeps an ambiguous quote as a value with every span (the reviewer decides)", () => {
		const f = byField({
			...GOOD,
			total_amount: found("275.00", "$275.00"),
		}).total_amount;
		expect(f?.value).toBe("275.00");
		expect(f?.evidenceSpans).toHaveLength(2);
	});
});
