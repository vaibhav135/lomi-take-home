import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FIELD_SPECS, isDocumentType } from "./field-specs.js";

describe("FIELD_SPECS", () => {
	it("matches fixtures/expected-fields.json exactly", () => {
		const json = JSON.parse(
			readFileSync(
				new URL("../../../fixtures/expected-fields.json", import.meta.url),
				"utf8",
			),
		);
		expect(FIELD_SPECS).toEqual(json);
	});

	it("recognises document types", () => {
		expect(isDocumentType("invoice")).toBe(true);
		expect(isDocumentType("receipt")).toBe(false);
		expect(isDocumentType("toString")).toBe(false); // not fooled by Object.prototype
	});
});
