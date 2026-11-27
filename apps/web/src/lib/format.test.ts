import { describe, expect, it } from "vitest";
import { displayValue, fieldLabel } from "./format";

describe("fieldLabel", () => {
	it.each([
		["due_date", "Due date"],
		["invoice_number", "Invoice number"],
		["average_rent_1br", "Average rent 1BR"],
		["year_over_year_rent_growth", "Year over year rent growth"],
	])("%s → %s", (field, label) => expect(fieldLabel(field)).toBe(label));
});

describe("displayValue", () => {
	it("formats money with a currency symbol and separators", () => {
		expect(displayValue("money", "5230.29")).toBe("$5,230.29");
		expect(displayValue("money", "-12.50")).toBe("-$12.50");
	});
	it("adds % to percent points", () =>
		expect(displayValue("percent", "4.2")).toBe("4.2%"));
	it("spells dates out without shifting the day across time zones", () => {
		expect(displayValue("date", "2025-03-01")).toBe("Mar 1, 2025");
		expect(displayValue("date", "2025-12-31")).toBe("Dec 31, 2025");
	});
	it("leaves strings and numbers as they are", () => {
		expect(displayValue("string", "MERIDIAN OFFICE SUPPLIES LLC")).toBe(
			"MERIDIAN OFFICE SUPPLIES LLC",
		);
		expect(displayValue("number", "24")).toBe("24");
	});
	it("passes gaps through and never hides a malformed value", () => {
		expect(displayValue("date", null)).toBeNull();
		expect(displayValue("money", "abc")).toBe("abc");
	});
});
