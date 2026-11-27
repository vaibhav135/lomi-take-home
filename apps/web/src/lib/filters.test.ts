import type {
	DocumentSummary,
	ExtractedValue,
	RunStatus,
} from "@lomi/contracts";
import { describe, expect, it } from "vitest";
import {
	countBy,
	DOCUMENT_FILTERS,
	matchesDocumentFilter,
	matchesValueFilter,
	parseFilter,
	VALUE_FILTERS,
} from "./filters";

const value = (over: Partial<ExtractedValue>): ExtractedValue => ({
	id: "v",
	field: "f",
	fieldType: "string",
	value: "x",
	gapReason: null,
	evidenceQuote: "x",
	evidenceSpans: [],
	status: "pending",
	review: null,
	effectiveValue: "x",
	carryOverReason: null,
	previous: null,
	...over,
});

const doc = (status: RunStatus, pending = 0): DocumentSummary => ({
	id: status,
	type: "invoice",
	title: status,
	createdAt: "2026-11-27T00:00:00Z",
	currentVersion: {
		versionNo: 1,
		createdAt: "2026-11-27T00:00:00Z",
		run: {
			status,
			attemptsMade: 1,
			error: null,
			model: null,
			inputTokens: null,
			outputTokens: null,
			createdAt: "2026-11-27T00:00:00Z",
			finishedAt: null,
		},
	},
	progress: { pending, approved: 0, corrected: 0, carried_over: 0 },
});

describe("value filters", () => {
	const pending = value({ status: "pending" });
	const approved = value({ status: "approved" });
	const carried = value({ status: "carried_over" });
	const gap = value({
		value: null,
		effectiveValue: null,
		gapReason: "not stated",
	});
	const filledGap = value({
		value: null,
		effectiveValue: "x",
		status: "corrected",
	});
	const changed = value({ carryOverReason: "value_changed" });

	it("splits to review / reviewed by status", () => {
		expect(matchesValueFilter(pending, "review")).toBe(true);
		expect(matchesValueFilter(approved, "review")).toBe(false);
		expect(matchesValueFilter(approved, "reviewed")).toBe(true);
		expect(matchesValueFilter(carried, "reviewed")).toBe(true);
		expect(matchesValueFilter(pending, "reviewed")).toBe(false);
	});

	it("gaps are values the document did not state, even once a reviewer filled them in", () => {
		expect(matchesValueFilter(gap, "gaps")).toBe(true);
		expect(matchesValueFilter(filledGap, "gaps")).toBe(true);
		expect(matchesValueFilter(pending, "gaps")).toBe(false);
	});

	it("changed means back for review because of a new version", () => {
		expect(matchesValueFilter(changed, "changed")).toBe(true);
		expect(matchesValueFilter(carried, "changed")).toBe(false);
	});

	it("all matches everything", () => {
		for (const v of [pending, approved, gap, changed])
			expect(matchesValueFilter(v, "all")).toBe(true);
	});

	it("counts every filter at once", () => {
		expect(
			countBy(
				[pending, approved, gap, changed],
				VALUE_FILTERS,
				matchesValueFilter,
			),
		).toEqual({
			all: 4,
			review: 3,
			reviewed: 1,
			gaps: 1,
			changed: 1,
		});
	});
});

describe("document filters", () => {
	it("groups by what the reviewer should do next", () => {
		expect(matchesDocumentFilter(doc("extracted", 2), "review")).toBe(true);
		expect(matchesDocumentFilter(doc("extracted", 0), "review")).toBe(false);
		expect(matchesDocumentFilter(doc("extracted", 0), "done")).toBe(true);
		expect(matchesDocumentFilter(doc("queued"), "progress")).toBe(true);
		expect(matchesDocumentFilter(doc("extracting"), "progress")).toBe(true);
		expect(matchesDocumentFilter(doc("failed"), "failed")).toBe(true);
		// Cancelled needs the same action as failed (retry), so it is listed with it.
		expect(matchesDocumentFilter(doc("cancelled"), "failed")).toBe(true);
	});

	it("puts every document in exactly one filter besides all", () => {
		const docs = [
			doc("extracted", 2),
			doc("extracted", 0),
			doc("queued"),
			doc("extracting"),
			doc("failed"),
			doc("cancelled"),
		];
		for (const d of docs) {
			const homes = DOCUMENT_FILTERS.filter(
				(f) => f !== "all" && matchesDocumentFilter(d, f),
			);
			expect(homes).toHaveLength(1);
		}
	});
});

describe("parseFilter", () => {
	it("accepts known values and falls back to all", () => {
		expect(parseFilter("gaps", VALUE_FILTERS)).toBe("gaps");
		expect(parseFilter("bogus", VALUE_FILTERS)).toBe("all");
		expect(parseFilter(null, VALUE_FILTERS)).toBe("all");
	});
});
