import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decideCarryOver, type FieldSnapshot } from "./carry-over.js";
import { locateEvidence } from "./evidence.js";

const fixture = (name: string) =>
	readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");

/** What the worker will do: validate the LLM's quote, keep the passages it covers, or make a gap. */
function snapshot(
	text: string,
	value: string | null,
	quote: string | null,
): FieldSnapshot {
	if (value === null || quote === null) return { value: null, passages: [] };
	const result = locateEvidence(text, quote);
	if (!result.found) return { value: null, passages: [] };
	return {
		value,
		passages: result.spans.map((s) => text.slice(s.start, s.end)),
	};
}

const field = (value: string | null, ...passages: string[]): FieldSnapshot => ({
	value,
	passages,
});
const reviewed = (f: FieldSnapshot) => ({ ...f, hasReview: true });

describe("decideCarryOver: one rule at a time", () => {
	const due = field("2025-10-14", "Due Date: 2025-10-14");

	it("gap in both versions → pending gap", () => {
		expect(decideCarryOver(reviewed(field(null)), field(null))).toEqual({
			outcome: "pending",
			reason: "gap",
		});
	});

	it("gap → value → pending new", () => {
		expect(decideCarryOver(reviewed(field(null)), due)).toEqual({
			outcome: "pending",
			reason: "new",
		});
	});

	it("value → gap → pending removed", () => {
		expect(decideCarryOver(reviewed(due), field(null))).toEqual({
			outcome: "pending",
			reason: "removed",
		});
	});

	it("different value → pending value_changed", () => {
		const cur = field("2025-11-13", "Due Date: 2025-11-13");
		expect(decideCarryOver(reviewed(due), cur)).toEqual({
			outcome: "pending",
			reason: "value_changed",
		});
	});

	it("quote occurs twice in either version → pending ambiguous", () => {
		const twice = field("2025-10-14", "2025-10-14", "2025-10-14");
		expect(decideCarryOver(reviewed(due), twice)).toEqual({
			outcome: "pending",
			reason: "ambiguous",
		});
		expect(decideCarryOver(reviewed(twice), due)).toEqual({
			outcome: "pending",
			reason: "ambiguous",
		});
	});

	it("same value, different passage → pending evidence_changed", () => {
		const prev = field("2350.00", "monthly rent of $2,350.00, due on");
		const cur = field(
			"2350.00",
			"monthly rent of $2,350.00 for the first 12 months",
		);
		expect(decideCarryOver(reviewed(prev), cur)).toEqual({
			outcome: "pending",
			reason: "evidence_changed",
		});
	});

	it("passages differing only in whitespace/line breaks are the same evidence", () => {
		const prev = field(
			"Harborview Residential LP",
			"Harborview\nResidential LP",
		);
		const cur = field(
			"Harborview Residential LP",
			"Harborview Residential  LP",
		);
		expect(decideCarryOver(reviewed(prev), cur)).toEqual({
			outcome: "carried",
		});
	});

	it("unchanged but never reviewed → pending unreviewed", () => {
		expect(decideCarryOver({ ...due, hasReview: false }, due)).toEqual({
			outcome: "pending",
			reason: "unreviewed",
		});
	});

	it("unchanged and reviewed → carried", () => {
		expect(decideCarryOver(reviewed(due), due)).toEqual({ outcome: "carried" });
	});
});

describe("decideCarryOver: invoice v1 → v2 fixture (the brief's acceptance test)", () => {
	const v1 = fixture("invoice-001.v1.txt");
	const v2 = fixture("invoice-001.v2.txt");

	// Stubbed LLM output: [field, v1 value, v1 quote, v2 value, v2 quote]
	const llm = [
		[
			"invoice_number",
			"INV-2025-0847",
			"Invoice Number: INV-2025-0847",
			"INV-2025-0847",
			"Invoice Number: INV-2025-0847",
		],
		[
			"issue_date",
			"2025-09-14",
			"Issue Date: 2025-09-14",
			"2025-09-14",
			"Issue Date: 2025-09-14",
		],
		[
			"due_date",
			"2025-10-14",
			"Due Date: 2025-10-14",
			"2025-11-13",
			"Due Date: 2025-11-13",
		],
		[
			"vendor_name",
			"MERIDIAN OFFICE SUPPLIES LLC",
			"MERIDIAN OFFICE SUPPLIES LLC",
			"MERIDIAN OFFICE SUPPLIES LLC",
			"MERIDIAN OFFICE SUPPLIES LLC",
		],
		[
			"total_amount",
			"5230.29",
			"Total Due: $5,230.29",
			"6126.45",
			"Total Due: $6,126.45",
		],
	] as const;

	it("leaves exactly due_date and total_amount to re-review; carries the rest", () => {
		const decisions = Object.fromEntries(
			llm.map(([name, v1Value, v1Quote, v2Value, v2Quote]) => [
				name,
				decideCarryOver(
					reviewed(snapshot(v1, v1Value, v1Quote)),
					snapshot(v2, v2Value, v2Quote),
				),
			]),
		);
		expect(decisions).toEqual({
			invoice_number: { outcome: "carried" },
			issue_date: { outcome: "carried" },
			due_date: { outcome: "pending", reason: "value_changed" },
			vendor_name: { outcome: "carried" },
			total_amount: { outcome: "pending", reason: "value_changed" },
		});
	});

	it("trap: a too-short v2 quote that also matches the new 'supersedes' sentence is ambiguous, never carried", () => {
		const prev = reviewed(snapshot(v1, "2025-09-14", "Issue Date: 2025-09-14"));
		const cur = snapshot(v2, "2025-09-14", "2025-09-14");
		expect(cur.passages).toHaveLength(2); // sanity: the trap is really in the fixture
		expect(decideCarryOver(prev, cur)).toEqual({
			outcome: "pending",
			reason: "ambiguous",
		});
	});
});
