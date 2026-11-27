import { describe, expect, it } from "vitest";
import { checkValueFormat } from "./value-format.js";

describe("checkValueFormat", () => {
	it.each([
		["date", "2025-03-01"],
		["date", "2024-02-29"], // leap day
		["money", "5230.29"],
		["money", "1985.00"],
		["money", "-12.50"], // credit notes
		["number", "24"],
		["number", "2.5"],
		["percent", "4.2"],
		["percent", "-0.3"],
		["string", "MERIDIAN OFFICE SUPPLIES LLC"],
	] as const)("accepts %s %j", (type, value) => {
		expect(checkValueFormat(type, value)).toEqual({ ok: true });
	});

	it.each([
		["date", "March 1, 2025"], // not normalised
		["date", "2025-02-30"], // not a real day
		["date", "2025-13-01"],
		["date", "2025-3-1"],
		["money", "$5,230.29"], // symbol / separators
		["money", "5230.3"], // must have 2 decimals
		["money", "1985"],
		["number", "twenty-four"],
		["number", "24 months"],
		["percent", "4.2%"], // symbol
		["percent", "0.042x"],
		["string", "   "],
		["string", ""],
	] as const)("rejects %s %j with a reason", (type, value) => {
		const result = checkValueFormat(type, value);
		expect(result.ok).toBe(false);
		expect(!result.ok && result.reason).toContain(type);
	});
});
