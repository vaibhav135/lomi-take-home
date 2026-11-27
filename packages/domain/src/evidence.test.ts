import { describe, expect, it } from "vitest";
import {
	type EvidenceResult,
	locateEvidence,
	normaliseText,
} from "./evidence.js";

// Excerpts of real unpdf output from fixtures/ (line breaks are the parser's).
const INVOICE = [
	"Invoice Number: INV-2025-0847",
	"Issue Date: 2025-09-14",
	"Due Date: 2025-10-14",
	"Delivery and assembly 1 $275.00 $275.00",
	"Total Due: $5,230.29",
].join("\n");

const LEASE = [
	"1. PARTIES. This Lease Agreement is entered into between Harborview",
	'Residential LP ("Landlord") and Dana Okafor ("Tenant").',
].join("\n");

/** What each span actually covers in the original text. */
function covered(text: string, result: EvidenceResult): string[] {
	if (!result.found)
		throw new Error(`expected found, got gap: ${result.reason}`);
	return result.spans.map((s) => text.slice(s.start, s.end));
}

describe("normaliseText", () => {
	it("collapses spaces, tabs and line breaks into single spaces and trims", () => {
		expect(normaliseText("  Harborview\n\tResidential   LP \n")).toBe(
			"Harborview Residential LP",
		);
	});

	it("unifies typographic dashes and quotes with their ASCII forms", () => {
		expect(normaliseText("“Tenant” – Dana’s — lease")).toBe(
			`"Tenant" - Dana's - lease`,
		);
	});
});

describe("locateEvidence", () => {
	it("finds an exact quote with one span covering it", () => {
		const result = locateEvidence(INVOICE, "Issue Date: 2025-09-14");
		expect(covered(INVOICE, result)).toEqual(["Issue Date: 2025-09-14"]);
	});

	it("finds a quote that spans a line break; the span covers the ORIGINAL text", () => {
		const result = locateEvidence(LEASE, "Harborview Residential LP");
		expect(covered(LEASE, result)).toEqual(["Harborview\nResidential LP"]);
	});

	it("tolerates extra whitespace in the quote", () => {
		const result = locateEvidence(INVOICE, "  Total Due:   $5,230.29 ");
		expect(covered(INVOICE, result)).toEqual(["Total Due: $5,230.29"]);
	});

	it("tolerates typographic quotes in the quote when the text has ASCII ones", () => {
		const result = locateEvidence(LEASE, "Dana Okafor (“Tenant”)");
		expect(covered(LEASE, result)).toEqual(['Dana Okafor ("Tenant")']);
	});

	it("returns every occurrence of an ambiguous quote, in document order", () => {
		const result = locateEvidence(INVOICE, "$275.00");
		expect(covered(INVOICE, result)).toEqual(["$275.00", "$275.00"]);
		const [first, second] = result.found ? result.spans : [];
		expect(first && second && first.start < second.start).toBe(true);
	});

	it("rejects a hallucinated quote with a reason", () => {
		const result = locateEvidence(INVOICE, "Total Due: $6,000.00");
		expect(result.found).toBe(false);
		expect(!result.found && result.reason).toMatch(/not found/i);
	});

	it("is case-insensitive; the span still covers the original casing", () => {
		const result = locateEvidence(INVOICE, "total due: $5,230.29");
		expect(covered(INVOICE, result)).toEqual(["Total Due: $5,230.29"]);
	});

	it("does not treat a missing space as a match", () => {
		expect(locateEvidence(INVOICE, "Total Due:$5,230.29").found).toBe(false);
	});

	it.each(["", "   ", "\n\t"])("rejects an empty quote %j", (quote) => {
		const result = locateEvidence(INVOICE, quote);
		expect(result.found).toBe(false);
		expect(!result.found && result.reason).toMatch(/empty/i);
	});
});
