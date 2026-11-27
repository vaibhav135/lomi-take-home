import { existsSync, readFileSync } from "node:fs";
import { FIELD_SPECS, validateExtraction } from "@lomi/domain";
import { describe, expect, it } from "vitest";
import { AnthropicExtractor } from "./anthropic-extractor.js";
import { parsePdf } from "./pdf.js";

// Real API call. Off by default: RUN_LIVE_LLM=1 pnpm --filter @lomi/extraction test
const ENV_FILE = new URL("../../../.env", import.meta.url);
if (process.env.RUN_LIVE_LLM && existsSync(ENV_FILE))
	process.loadEnvFile(ENV_FILE);

describe.skipIf(!process.env.RUN_LIVE_LLM)(
	"live: AnthropicExtractor on the invoice fixture",
	() => {
		it("extracts every invoice field with verbatim evidence", {
			timeout: 60_000,
		}, async () => {
			const pdf = new Uint8Array(
				readFileSync(
					new URL(
						"../../../fixtures/documents/invoice-001.pdf",
						import.meta.url,
					),
				),
			);
			const { text } = await parsePdf(pdf);
			const result = await new AnthropicExtractor({
				model: process.env.LLM_MODEL,
			}).extract({ documentType: "invoice", text });
			const fields = Object.fromEntries(
				validateExtraction(text, FIELD_SPECS.invoice, result.output).map(
					(f) => [f.field, f],
				),
			);
			console.log(
				`model=${result.model} in=${result.usage.inputTokens} out=${result.usage.outputTokens}`,
			);

			expect(fields.invoice_number?.value).toBe("INV-2025-0847");
			expect(fields.issue_date?.value).toBe("2025-09-14");
			expect(fields.due_date?.value).toBe("2025-10-14");
			expect(fields.vendor_name?.value).toBe("MERIDIAN OFFICE SUPPLIES LLC");
			expect(fields.total_amount?.value).toBe("5230.29");
		});
	},
);
