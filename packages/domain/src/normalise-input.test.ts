import { describe, expect, it } from "vitest";
import { normaliseInput } from "./normalise-input.js";

const ok = (value: string) => ({ ok: true, value });

describe("normaliseInput", () => {
	it.each([
		["123", "123.00"],
		["1,985", "1985.00"],
		["$1,985.5", "1985.50"],
		[" $ 5,230.29 ", "5230.29"],
		["-12.5", "-12.50"],
		["0", "0.00"],
	])("money %j → %j", (raw, value) =>
		expect(normaliseInput("money", raw)).toEqual(ok(value)),
	);

	it("rejects money with more than 2 decimals instead of rounding it", () => {
		const result = normaliseInput("money", "12.345");
		expect(result.ok).toBe(false);
		expect(!result.ok && result.reason).toMatch(/2 decimals/);
	});

	it.each([
		["4.2%", "4.2"],
		["4.2 %", "4.2"],
		["4", "4"],
		["-0.3%", "-0.3"],
	])("percent %j → %j", (raw, value) =>
		expect(normaliseInput("percent", raw)).toEqual(ok(value)),
	);

	it.each([
		["1,000", "1000"],
		[" 24 ", "24"],
	])("number %j → %j", (raw, value) =>
		expect(normaliseInput("number", raw)).toEqual(ok(value)),
	);

	it("keeps ISO dates and rejects anything else (the UI uses a date picker)", () => {
		expect(normaliseInput("date", "2025-03-01")).toEqual(ok("2025-03-01"));
		expect(normaliseInput("date", "2025-02-30").ok).toBe(false);
	});

	it("trims and collapses whitespace in strings, keeping case", () => {
		expect(normaliseInput("string", "  Meridian   Office ")).toEqual(
			ok("Meridian Office"),
		);
	});

	it.each([
		["money", "abc"],
		["money", "1.2.3"],
		["percent", "high"],
		["number", "twenty"],
		["string", "   "],
	] as const)("rejects unreadable %s %j with a reason", (type, raw) => {
		const result = normaliseInput(type, raw);
		expect(result.ok).toBe(false);
		expect(!result.ok && result.reason.length).toBeGreaterThan(0);
	});

	it("only ever returns values the API's strict check accepts", async () => {
		const { checkValueFormat } = await import("./value-format.js");
		for (const [type, raw] of [
			["money", "$1,985"],
			["percent", "4.2%"],
			["number", "1,000"],
			["string", " x "],
		] as const) {
			const result = normaliseInput(type, raw);
			expect(result.ok && checkValueFormat(type, result.value)).toEqual({
				ok: true,
			});
		}
	});
});
