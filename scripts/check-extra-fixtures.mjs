// Runs every fixture in fixtures/extra/ through the real pipeline (parsePdf → Claude → validateExtraction)
// and compares with expected.json. Costs well under a cent with Haiku.
// Usage (repo root, after `pnpm build`): node --env-file=.env scripts/check-extra-fixtures.mjs
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const { FIELD_SPECS, validateExtraction } = await import(
	join(ROOT, "packages/domain/dist/index.js")
);
const { AnthropicExtractor, parsePdf } = await import(
	join(ROOT, "packages/extraction/dist/index.js")
);

const dir = join(ROOT, "fixtures/extra");
const docs = JSON.parse(await readFile(join(dir, "expected.json"), "utf8"));
const extractor = new AnthropicExtractor({ model: process.env.LLM_MODEL });

let problems = 0;
for (const doc of docs) {
	const bytes = new Uint8Array(await readFile(join(dir, doc.file)));
	if (doc.expectedUpload === 400) {
		const isPdf =
			Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-";
		console.log(
			`${isPdf ? "✗" : "✓"} ${doc.file}: ${isPdf ? "unexpectedly looks like a PDF" : "not a PDF (upload rejects it)"}`,
		);
		if (isPdf) problems++;
		continue;
	}
	let parsed;
	try {
		parsed = await parsePdf(bytes);
	} catch (error) {
		const ok = doc.expectedRun === "failed";
		console.log(
			`${ok ? "✓" : "✗"} ${doc.file}: parse failed (${error.message})`,
		);
		if (!ok) problems++;
		continue;
	}
	const result = await extractor.extract({
		documentType: doc.type,
		text: parsed.text,
	});
	const fields = validateExtraction(
		parsed.text,
		FIELD_SPECS[doc.type],
		result.output,
	);
	const issues = [];
	for (const f of fields) {
		const want = doc.expected[f.field];
		if (f.value !== want)
			issues.push(
				`${f.field}: got ${JSON.stringify(f.value)}${f.gapReason ? ` (${f.gapReason})` : ""}, expected ${JSON.stringify(want)}`,
			);
		if (f.evidenceSpans.length > 1)
			issues.push(
				`${f.field}: ambiguous quote (${f.evidenceSpans.length}x)${doc.expectedAmbiguous?.includes(f.field) ? " [expected]" : ""}`,
			);
	}
	const real = issues.filter((i) => !i.endsWith("[expected]"));
	problems += real.length;
	console.log(
		`${real.length ? "✗" : "✓"} ${doc.file} (${parsed.text.length} chars, ${result.usage.inputTokens}/${result.usage.outputTokens} tokens)`,
	);
	for (const i of issues) console.log(`    ${i}`);
}
console.log(
	problems
		? `\n${problems} unexpected result(s)`
		: "\nall fixtures behave as documented",
);
