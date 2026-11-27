export type Mark = { id: string; start: number; end: number };
export type Segment = { text: string; start: number; markIds: string[] };

/**
 * Cut `text` into consecutive segments so each one is covered by the same set of marks.
 * Handles overlapping and nested quotes; marks outside the text are clipped.
 *
 * Approach: every mark start/end is a cut point; between two consecutive cuts the set of
 * covering marks is constant. O(cuts × marks), which is nothing for a page of text.
 */
export function segmentText(text: string, marks: Mark[]): Segment[] {
	const clipped = marks
		.map((m) => ({
			...m,
			start: Math.max(0, m.start),
			end: Math.min(text.length, m.end),
		}))
		.filter((m) => m.end > m.start);
	const cuts = [
		...new Set([0, text.length, ...clipped.flatMap((m) => [m.start, m.end])]),
	].sort((a, b) => a - b);

	const segments: Segment[] = [];
	for (let i = 0; i < cuts.length - 1; i++) {
		const start = cuts[i] as number;
		const end = cuts[i + 1] as number;
		const markIds = [
			...new Set(
				clipped
					.filter((m) => m.start <= start && m.end >= end)
					.map((m) => m.id),
			),
		];
		segments.push({ text: text.slice(start, end), start, markIds });
	}
	return segments;
}
