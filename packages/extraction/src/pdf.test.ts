import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ExtractionFailure } from "./errors.js";
import { parsePdf } from "./pdf.js";

const fixture = (name: string) =>
	new Uint8Array(
		readFileSync(
			new URL(`../../../fixtures/documents/${name}`, import.meta.url),
		),
	);

/** A valid one-page PDF with no text on it: what a scanned document looks like to a text parser. */
const BLANK_PDF = new TextEncoder().encode(
	"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
);

describe("parsePdf", () => {
	it("extracts the text layer and names the parser with its version", async () => {
		const { text, parser } = await parsePdf(fixture("invoice-001.pdf"));
		expect(text).toContain("Invoice Number: INV-2025-0847");
		expect(text).toContain("Total Due: $5,230.29");
		expect(parser).toMatch(/^unpdf@\d+\.\d+\.\d+$/);
	});

	it("is deterministic: the same bytes give the same text (carry-over depends on it)", async () => {
		const a = await parsePdf(fixture("lease-excerpt-001.pdf"));
		const b = await parsePdf(fixture("lease-excerpt-001.pdf"));
		expect(a.text).toBe(b.text);
	});

	it("fails permanently on bytes that are not a PDF", async () => {
		const error = await parsePdf(new TextEncoder().encode("not a pdf")).catch(
			(e: unknown) => e,
		);
		expect(error).toBeInstanceOf(ExtractionFailure);
		expect((error as ExtractionFailure).retryable).toBe(false);
	});

	it("fails permanently on a PDF with no text layer", async () => {
		const error = await parsePdf(BLANK_PDF).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ExtractionFailure);
		expect((error as ExtractionFailure).retryable).toBe(false);
		expect((error as Error).message).toMatch(/no text/i);
	});
});
