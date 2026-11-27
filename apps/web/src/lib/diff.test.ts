import { describe, expect, it } from "vitest";
import { type DiffPart, wordDiff } from "./diff";

const render = (parts: DiffPart[]) =>
	parts
		.map((p) =>
			p.kind === "same"
				? p.text
				: p.kind === "removed"
					? `[-${p.text}-]`
					: `{+${p.text}+}`,
		)
		.join("");

describe("wordDiff", () => {
	it("marks the changed word only", () => {
		expect(
			render(wordDiff("Due Date: 2025-10-14", "Due Date: 2025-11-13")),
		).toBe("Due Date: [-2025-10-14-]{+2025-11-13+}");
	});

	it("shows added words", () => {
		expect(
			render(
				wordDiff(
					"monthly rent of $2,350.00, due on",
					"monthly rent of $2,350.00 for the first 12 months, due on",
				),
			),
		).toBe(
			"monthly rent of [-$2,350.00,-]{+$2,350.00 for the first 12 months,+} due on",
		);
	});

	it("reconstructs both texts exactly", () => {
		const before = "Total Due: $5,230.29";
		const after = "Amount Due Now: $6,126.45";
		const parts = wordDiff(before, after);
		expect(
			parts
				.filter((p) => p.kind !== "added")
				.map((p) => p.text)
				.join(""),
		).toBe(before);
		expect(
			parts
				.filter((p) => p.kind !== "removed")
				.map((p) => p.text)
				.join(""),
		).toBe(after);
	});

	it("returns one unchanged part for identical text", () => {
		expect(wordDiff("same text", "same text")).toEqual([
			{ text: "same text", kind: "same" },
		]);
	});

	it("handles empty sides", () => {
		expect(wordDiff("", "new")).toEqual([{ text: "new", kind: "added" }]);
		expect(wordDiff("old", "")).toEqual([{ text: "old", kind: "removed" }]);
	});
});
