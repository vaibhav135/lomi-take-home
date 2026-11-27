export type FieldType = "string" | "date" | "money" | "number" | "percent";

export type FormatCheck = { ok: true } | { ok: false; reason: string };

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONEY = /^-?\d+\.\d{2}$/; // exactly 2 decimals, so "1985" and "1985.00" can never both exist
const NUMBER = /^-?\d+(\.\d+)?$/;

/** Check that an LLM-normalised value is in our canonical format for its field type. */
export function checkValueFormat(type: FieldType, value: string): FormatCheck {
	switch (type) {
		case "date":
			return isRealIsoDate(value)
				? { ok: true }
				: fail(type, "expected a real calendar date as YYYY-MM-DD");
		case "money":
			return MONEY.test(value)
				? { ok: true }
				: fail(
						type,
						"expected a decimal with 2 places, no symbol or separators (e.g. 5230.29)",
					);
		case "number":
			return NUMBER.test(value)
				? { ok: true }
				: fail(type, "expected a plain number (e.g. 24)");
		case "percent":
			return NUMBER.test(value)
				? { ok: true }
				: fail(type, "expected percentage points without % (e.g. 4.2)");
		case "string":
			return value.trim().length > 0
				? { ok: true }
				: fail(type, "expected a non-empty string");
	}
}

function fail(type: FieldType, expected: string): FormatCheck {
	return { ok: false, reason: `${type}: ${expected}` };
}

/**
 * Regex alone accepts "2025-02-30". Round-tripping through a UTC Date catches it:
 * JS rolls invalid days over (Feb 30 → Mar 2), so the parts no longer match.
 */
function isRealIsoDate(value: string): boolean {
	const m = ISO_DATE.exec(value);
	if (!m) return false;
	const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const d = new Date(Date.UTC(year, month - 1, day));
	return (
		d.getUTCFullYear() === year &&
		d.getUTCMonth() === month - 1 &&
		d.getUTCDate() === day
	);
}
