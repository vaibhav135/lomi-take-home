import { describe, expect, it } from "vitest";
import { segmentText } from "./segments";

const TEXT = "Issue Date: 2025-09-14\nDue Date: 2025-10-14";

describe("segmentText", () => {
	it("returns the whole text as one plain segment without marks", () => {
		expect(segmentText(TEXT, [])).toEqual([
			{ text: TEXT, start: 0, markIds: [] },
		]);
	});

	it("cuts around a mark, keeping the original text exactly", () => {
		const segments = segmentText(TEXT, [{ id: "due", start: 23, end: 43 }]);
		expect(segments.map((s) => s.text).join("")).toBe(TEXT);
		expect(segments.find((s) => s.markIds.includes("due"))?.text).toBe(
			"Due Date: 2025-10-14",
		);
	});

	it("marks every occurrence of an ambiguous quote", () => {
		const text = "$275.00 $275.00";
		const segments = segmentText(text, [
			{ id: "amt", start: 0, end: 7 },
			{ id: "amt", start: 8, end: 15 },
		]);
		expect(
			segments.filter((s) => s.markIds.includes("amt")).map((s) => s.text),
		).toEqual(["$275.00", "$275.00"]);
	});

	it("splits overlapping marks into shared and single parts", () => {
		const segments = segmentText("abcdef", [
			{ id: "x", start: 0, end: 4 },
			{ id: "y", start: 2, end: 6 },
		]);
		expect(segments).toEqual([
			{ text: "ab", start: 0, markIds: ["x"] },
			{ text: "cd", start: 2, markIds: ["x", "y"] },
			{ text: "ef", start: 4, markIds: ["y"] },
		]);
	});

	it("clips marks that fall outside the text and ignores empty ones", () => {
		const segments = segmentText("abc", [
			{ id: "x", start: 2, end: 99 },
			{ id: "y", start: 1, end: 1 },
		]);
		expect(segments).toEqual([
			{ text: "ab", start: 0, markIds: [] },
			{ text: "c", start: 2, markIds: ["x"] },
		]);
	});
});
