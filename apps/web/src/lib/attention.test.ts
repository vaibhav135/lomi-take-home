import type {
	DocumentSummary,
	ExtractedValue,
	RunStatus,
} from "@lomi/contracts";
import { describe, expect, it } from "vitest";
import {
	attentionRank,
	groupValues,
	isActive,
	needsReview,
	sortByAttention,
} from "./attention";

const value = (
	field: string,
	status: ExtractedValue["status"],
): ExtractedValue => ({
	id: field,
	field,
	fieldType: "string",
	value: "x",
	gapReason: null,
	evidenceQuote: "x",
	evidenceSpans: [],
	status,
	review: null,
	effectiveValue: "x",
	carryOverReason: null,
	previous: null,
});

const doc = (
	id: string,
	status: RunStatus | null,
	pending = 0,
): DocumentSummary => ({
	id,
	type: "invoice",
	title: id,
	createdAt: "2026-11-27T00:00:00Z",
	currentVersion: {
		versionNo: 1,
		createdAt: "2026-11-27T00:00:00Z",
		run: status && {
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

describe("values", () => {
	it("only pending values need review", () => {
		expect(needsReview(value("a", "pending"))).toBe(true);
		for (const s of ["approved", "corrected", "carried_over"] as const)
			expect(needsReview(value("a", s))).toBe(false);
	});

	it("groups into needs-review and done, keeping document order", () => {
		const values = [
			value("a", "carried_over"),
			value("b", "pending"),
			value("c", "approved"),
			value("d", "pending"),
		];
		const { needsReview: todo, done } = groupValues(values);
		expect(todo.map((v) => v.field)).toEqual(["b", "d"]);
		expect(done.map((v) => v.field)).toEqual(["a", "c"]);
	});
});

describe("documents", () => {
	it("ranks failed first, then work to review, then running, then done", () => {
		const docs = [
			doc("done", "extracted", 0),
			doc("running", "extracting"),
			doc("to-review", "extracted", 2),
			doc("failed", "failed"),
			doc("queued", "queued"),
			doc("cancelled", "cancelled"),
		];
		expect(sortByAttention(docs).map((d) => d.id)).toEqual([
			"failed",
			"to-review",
			"running",
			"queued",
			"cancelled",
			"done",
		]);
		expect(attentionRank(doc("failed", "failed"))).toBeLessThan(
			attentionRank(doc("x", "extracted", 1)),
		);
	});

	it("keeps the original order among equals (stable)", () => {
		const docs = [doc("b", "extracted", 1), doc("a", "extracted", 3)];
		expect(sortByAttention(docs).map((d) => d.id)).toEqual(["b", "a"]);
	});

	it("is active while queued or extracting", () => {
		expect(isActive(doc("x", "queued"))).toBe(true);
		expect(isActive(doc("x", "extracting"))).toBe(true);
		expect(isActive(doc("x", "extracted"))).toBe(false);
		expect(isActive(doc("x", null))).toBe(false);
	});
});
