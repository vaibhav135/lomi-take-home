import { describe, expect, it } from "vitest";
import {
	DocumentType,
	FieldType,
	PendingReason,
	ReviewRequest,
} from "./index.js";

describe("contracts", () => {
	it("mirror the domain's enums (no drift between API and worker)", async () => {
		const domain = await import("@lomi/domain");
		expect(DocumentType.options).toEqual(Object.keys(domain.FIELD_SPECS));
		const domainFieldTypes = new Set(
			Object.values(domain.FIELD_SPECS).flatMap((specs) =>
				specs.map((s) => s.type),
			),
		);
		expect(new Set(FieldType.options)).toEqual(domainFieldTypes);
		expect(PendingReason.options).toContain("value_changed");
	});

	it("accept approve and correct reviews; a correction needs a non-blank value", () => {
		expect(ReviewRequest.parse({ action: "approve" })).toEqual({
			action: "approve",
		});
		expect(
			ReviewRequest.parse({
				action: "correct",
				value: " 2025-10-15 ",
				note: "typo",
			}),
		).toEqual({
			action: "correct",
			value: "2025-10-15",
			note: "typo",
		});
		expect(
			ReviewRequest.safeParse({ action: "correct", value: "  " }).success,
		).toBe(false);
		expect(ReviewRequest.safeParse({ action: "reject" }).success).toBe(false);
	});
});
