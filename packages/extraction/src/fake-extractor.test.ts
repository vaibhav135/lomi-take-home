import { describe, expect, it } from "vitest";
import { FakeExtractor } from "./fake-extractor.js";

describe("FakeExtractor", () => {
	it("answers from the provided function and records calls", async () => {
		const fake = new FakeExtractor(() => ({
			invoice_number: { value: "X", evidence: "X", gap_reason: null },
		}));
		const result = await fake.extract({ documentType: "invoice", text: "X" });
		expect(result.output.invoice_number?.value).toBe("X");
		expect(result.model).toBe("fake");
		expect(fake.calls).toEqual([{ documentType: "invoice", text: "X" }]);
	});

	it("propagates errors thrown by the function (to simulate failures)", async () => {
		const fake = new FakeExtractor(() => {
			throw new Error("LLM down");
		});
		await expect(
			fake.extract({ documentType: "invoice", text: "" }),
		).rejects.toThrow("LLM down");
	});
});
