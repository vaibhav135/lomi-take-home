import { readFileSync } from "node:fs";
import { extractText, getDocumentProxy } from "unpdf";
import { ExtractionFailure } from "./errors.js";

export type ParsedPdf = { text: string; parser: string };

/** unpdf does not export its package.json, so resolve its entry point and walk up to it. */
const UNPDF_VERSION: string = JSON.parse(
	readFileSync(
		new URL("../package.json", import.meta.resolve("unpdf")),
		"utf8",
	),
).version;
const PARSER = `unpdf@${UNPDF_VERSION}`;

/** Extract the text layer of a PDF. Throws a permanent ExtractionFailure for unreadable or text-less PDFs. */
export async function parsePdf(bytes: Uint8Array): Promise<ParsedPdf> {
	let text: string;
	try {
		// pdf.js may take ownership of the buffer; give it a copy so the caller's bytes stay intact.
		const pdf = await getDocumentProxy(new Uint8Array(bytes));
		text = (await extractText(pdf, { mergePages: true })).text;
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new ExtractionFailure(`could not parse PDF: ${reason}`, false, {
			cause: error,
		});
	}
	if (text.trim().length === 0) {
		throw new ExtractionFailure(
			"PDF has no text layer (scanned image?); OCR is not supported",
			false,
		);
	}
	return { text, parser: PARSER };
}
