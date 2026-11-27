import type { FieldType } from "@lomi/contracts";

const UPPER = new Set(["1br", "2br", "3br", "id", "po", "vat"]);

/** "due_date" → "Due date"; known abbreviations stay upper-case. */
export function fieldLabel(field: string): string {
	const words = field
		.split("_")
		.map((w) => (UPPER.has(w) ? w.toUpperCase() : w));
	const [first = "", ...rest] = words;
	return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ");
}

const money = new Intl.NumberFormat("en-US", {
	style: "currency",
	currency: "USD",
});
// timeZone UTC: "2025-03-01" parses as UTC midnight; formatting in local time would show Feb 28 west of UTC.
const date = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC",
});

/** Canonical stored value → how a reviewer reads it. Storage never changes; this is display only. */
export function displayValue(
	type: FieldType,
	value: string | null,
): string | null {
	if (value === null) return null;
	switch (type) {
		case "money": {
			const n = Number(value);
			return /^-?\d+\.\d{2}$/.test(value) && Number.isFinite(n)
				? money.format(n)
				: value;
		}
		case "percent":
			return /^-?\d+(\.\d+)?$/.test(value) ? `${value}%` : value;
		case "date": {
			const d = /^\d{4}-\d{2}-\d{2}$/.test(value)
				? new Date(`${value}T00:00:00Z`)
				: null;
			return d && !Number.isNaN(d.getTime()) ? date.format(d) : value;
		}
		default:
			return value;
	}
}
