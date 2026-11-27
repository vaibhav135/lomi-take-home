// Model comparison for extraction: every current model x every fixture x 3 runs, graded in code with the
// same evidence/format checks the worker uses. Costs ~$0.30.
// Usage (repo root, after `pnpm build`): node --env-file=.env scripts/model-eval.mjs
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import { extractText, getDocumentProxy } from "unpdf";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const { locateEvidence, checkValueFormat } = await import(
	join(REPO, "packages/domain/dist/index.js")
);
const FIELDS = JSON.parse(
	await readFile(join(REPO, "fixtures/expected-fields.json"), "utf8"),
);

const MODELS = [
	{ id: "claude-haiku-5-5", in: 0.1, out: 0.5 },
	{ id: "claude-sonnet-5-5", in: 2, out: 10 },
	{ id: "claude-opus-5-5", in: 4, out: 20 },
];
const RUNS = 3;

// Ground truth, read by hand from the PDFs. null = must be a gap.
const DOCS = [
	{
		file: "invoice-001.pdf",
		type: "invoice",
		expected: {
			invoice_number: "INV-2025-0847",
			issue_date: "2025-09-14",
			due_date: "2025-10-14",
			vendor_name: "MERIDIAN OFFICE SUPPLIES LLC",
			total_amount: "5230.29",
		},
	},
	{
		file: "invoice-001.v2.pdf",
		type: "invoice",
		expected: {
			invoice_number: "INV-2025-0847",
			issue_date: "2025-09-14",
			due_date: "2025-11-13",
			vendor_name: "MERIDIAN OFFICE SUPPLIES LLC",
			total_amount: "6126.45",
		},
	},
	{
		file: "lease-excerpt-001.pdf",
		type: "lease",
		expected: {
			tenant_name: "Dana Okafor",
			monthly_rent: "2350.00",
			security_deposit: "3525.00",
			lease_start: "2025-03-01",
			term_months: "24",
		},
	},
	{
		file: "market-report-excerpt-001.pdf",
		type: "market_report",
		expected: {
			report_quarter: "Q3 2025",
			market_area: "Eastport-Harborview Submarket",
			vacancy_rate: "4.2",
			average_rent_1br: "1985.00",
			year_over_year_rent_growth: "3.8",
			median_household_income: null,
		},
	},
];

const SYSTEM = `You extract fields from the text of a business document. The text was produced by a PDF parser.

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

function schemaFor(type) {
	// No unions: structured outputs allows at most 16 union-typed parameters per schema.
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
	};
	const names = FIELDS[type].map((f) => f.field);
	return {
		type: "object",
		properties: Object.fromEntries(names.map((n) => [n, field])),
		required: names,
		additionalProperties: false,
	};
}
const toLlmOutput = (raw) =>
	Object.fromEntries(
		Object.entries(raw).map(([k, f]) => [
			k,
			f.found
				? { value: f.value, evidence: f.evidence, gap_reason: null }
				: { value: null, evidence: null, gap_reason: f.gap_reason || null },
		]),
	);

const client = new Anthropic();
const texts = {};
for (const d of DOCS) {
	const pdf = await getDocumentProxy(
		new Uint8Array(await readFile(join(REPO, "fixtures/documents", d.file))),
	);
	texts[d.file] = (await extractText(pdf, { mergePages: true })).text;
}

async function extract(model, doc) {
	const fields = FIELDS[doc.type]
		.map((f) => `- ${f.field} (${f.type})`)
		.join("\n");
	const t0 = performance.now();
	const res = await client.messages.parse({
		model: model.id,
		max_tokens: 4000,
		system: SYSTEM,
		output_config: {
			effort: "low",
			format: jsonSchemaOutputFormat(schemaFor(doc.type), { transform: false }),
		},
		messages: [
			{
				role: "user",
				content: `Document type: ${doc.type}\nFields:\n${fields}\n\n<document>\n${texts[doc.file]}\n</document>`,
			},
		],
	});
	const ms = performance.now() - t0;
	if (res.stop_reason !== "end_turn")
		throw new Error(`stop_reason=${res.stop_reason}`);
	return { out: toLlmOutput(res.parsed_output), usage: res.usage, ms };
}

function grade(doc, out) {
	const issues = [];
	for (const f of FIELDS[doc.type]) {
		const got = out[f.field];
		const want = doc.expected[f.field];
		if (want === null) {
			if (got.value !== null)
				issues.push(
					`${f.field}: expected gap, got ${JSON.stringify(got.value)}`,
				);
			continue;
		}
		if (got.value !== want)
			issues.push(
				`${f.field}: value ${JSON.stringify(got.value)} != ${JSON.stringify(want)}`,
			);
		const fmt =
			got.value === null ? { ok: false } : checkValueFormat(f.type, got.value);
		if (!fmt.ok) issues.push(`${f.field}: format ${fmt.reason ?? "null"}`);
		const ev = got.evidence
			? locateEvidence(texts[doc.file], got.evidence)
			: { found: false, reason: "no evidence" };
		if (!ev.found)
			issues.push(
				`${f.field}: evidence not verbatim ${JSON.stringify(got.evidence)}`,
			);
		else if (ev.spans.length > 1)
			issues.push(
				`${f.field}: evidence ambiguous (${ev.spans.length}x) ${JSON.stringify(got.evidence)}`,
			);
	}
	return issues;
}

const report = [];
for (const model of MODELS) {
	const jobs = DOCS.flatMap((doc) => Array.from({ length: RUNS }, () => doc));
	const results = await Promise.all(
		jobs.map(async (doc) => {
			try {
				const r = await extract(model, doc);
				return { doc: doc.file, ...r, issues: grade(doc, r.out) };
			} catch (e) {
				return { doc: doc.file, error: String(e.message ?? e) };
			}
		}),
	);
	const ok = results.filter((r) => !r.error);
	const fieldsTotal = ok.reduce((n, r) => n + Object.keys(r.out).length, 0);
	const issueCount = ok.reduce((n, r) => n + r.issues.length, 0);
	const inTok = ok.reduce((n, r) => n + r.usage.input_tokens, 0);
	const outTok = ok.reduce((n, r) => n + r.usage.output_tokens, 0);
	const cost = (inTok * model.in + outTok * model.out) / 1e6;
	const ms = ok.map((r) => r.ms).sort((a, b) => a - b);
	report.push({
		model: model.id,
		runs: results.length,
		errors: results.filter((r) => r.error).map((r) => `${r.doc}: ${r.error}`),
		cleanRuns: ok.filter((r) => r.issues.length === 0).length,
		fieldsChecked: fieldsTotal,
		issues: issueCount,
		avgInTok: Math.round(inTok / ok.length),
		avgOutTok: Math.round(outTok / ok.length),
		costPerDoc: +(cost / ok.length).toFixed(5),
		p50ms: Math.round(ms[Math.floor(ms.length / 2)] ?? 0),
		maxMs: Math.round(ms.at(-1) ?? 0),
		issueList: [
			...new Set(ok.flatMap((r) => r.issues.map((i) => `${r.doc} ${i}`))),
		],
		sample: ok[0]?.out,
	});
}
await writeFile(
	join(REPO, "scripts/model-eval.report.json"),
	JSON.stringify(report, null, 2),
);
for (const r of report) {
	const { issueList, sample, ...summary } = r;
	console.log(JSON.stringify(summary));
	for (const i of issueList) console.log("   -", i);
}
