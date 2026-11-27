import { normaliseText } from "./evidence.js";
import {
	checkValueFormat,
	type FieldType,
	type FormatCheck,
} from "./value-format.js";

export type NormalisedInput =
	| { ok: true; value: string }
	| Extract<FormatCheck, { ok: false }>;

// Presentation only: thousands separators, spaces, a leading currency symbol.
const stripNumberDecoration = (raw: string) =>
	raw.replace(/[\s,]/g, "").replace(/^(-?)\$/, "$1");

/**
 * What a person types → the canonical form we store (or why it can't be read).
 * Lenient on presentation (currency symbol, separators, %, spaces), strict on meaning:
 * money with more than 2 decimals is rejected, never rounded.
 */
export function normaliseInput(type: FieldType, raw: string): NormalisedInput {
	let value: string;
	switch (type) {
		case "money": {
			const n = stripNumberDecoration(raw);
			const m = /^(-?\d+)(?:\.(\d{1,2}))?$/.exec(n);
			if (!m) {
				return /^-?\d+\.\d{3,}$/.test(n)
					? { ok: false, reason: "money: use at most 2 decimals" }
					: {
							ok: false,
							reason: "money: enter an amount, e.g. 1985 or 1,985.50",
						};
			}
			value = `${m[1]}.${(m[2] ?? "").padEnd(2, "0")}`;
			break;
		}
		case "percent":
			value = raw.replace(/\s/g, "").replace(/%$/, "");
			break;
		case "number":
			value = stripNumberDecoration(raw);
			break;
		case "date":
			value = raw.trim();
			break;
		case "string":
			value = normaliseText(raw);
			break;
	}
	// One source of truth: whatever we produce must pass the API's strict check.
	const check = checkValueFormat(type, value);
	return check.ok ? { ok: true, value } : check;
}
