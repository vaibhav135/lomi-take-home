import { describe, expect, it } from "vitest";
import { resolveTheme, toggledTheme } from "./theme-logic";

describe("theme", () => {
	it("follows the OS until the reviewer chooses", () => {
		expect(resolveTheme("system", true)).toBe("dark");
		expect(resolveTheme("system", false)).toBe("light");
		expect(resolveTheme("light", true)).toBe("light");
		expect(resolveTheme("dark", false)).toBe("dark");
	});

	it("every click visibly changes the theme, starting from a dark OS (the reported bug)", () => {
		let shown = resolveTheme("system", true);
		for (let click = 0; click < 4; click++) {
			const next = toggledTheme(shown);
			expect(next).not.toBe(shown);
			shown = resolveTheme(next, true);
		}
	});
});
