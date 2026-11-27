export type DiffPart = { text: string; kind: "same" | "removed" | "added" };

type Op = { text: string; kind: DiffPart["kind"] };

/**
 * Word-level diff of two passages, for showing a reviewer what changed in the evidence.
 *
 * Longest common subsequence over tokens (words and whitespace runs), O(n·m): passages are a sentence or two.
 * Then each run of changes becomes ONE block, old text then new text, with the spaces inside the run folded
 * in. A raw token diff would interleave those spaces with the change ("{+for+} {+the+} {+first+}").
 */
export function wordDiff(before: string, after: string): DiffPart[] {
	const a = before.split(/(\s+)/).filter(Boolean);
	const b = after.split(/(\s+)/).filter(Boolean);

	// lcs(i, j) = length of the LCS of a[i..] and b[j..], in one flat array (row width b.length + 1).
	const width = b.length + 1;
	const table = new Int32Array((a.length + 1) * width);
	const lcs = (i: number, j: number) => table[i * width + j] ?? 0;
	const tokenA = (i: number) => a[i] ?? "";
	const tokenB = (j: number) => b[j] ?? "";
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			table[i * width + j] =
				tokenA(i) === tokenB(j)
					? lcs(i + 1, j + 1) + 1
					: Math.max(lcs(i + 1, j), lcs(i, j + 1));
		}
	}
	const ops: Op[] = [];
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && tokenA(i) === tokenB(j)) {
			ops.push({ text: tokenA(i), kind: "same" });
			i++;
			j++;
		} else if (
			j < b.length &&
			(i === a.length || lcs(i, j + 1) >= lcs(i + 1, j))
		) {
			ops.push({ text: tokenB(j), kind: "added" });
			j++;
		} else {
			ops.push({ text: tokenA(i), kind: "removed" });
			i++;
		}
	}

	// Group: a whitespace-only "same" op between two changes belongs to the change block (on both sides).
	const parts: DiffPart[] = [];
	let removed = "";
	let added = "";
	const flush = () => {
		if (removed) parts.push({ text: removed, kind: "removed" });
		if (added) parts.push({ text: added, kind: "added" });
		removed = "";
		added = "";
	};
	const isChange = (op: Op | undefined) =>
		op !== undefined && op.kind !== "same";
	ops.forEach((op, k) => {
		const inBlock = removed !== "" || added !== "";
		if (op.kind === "removed") removed += op.text;
		else if (op.kind === "added") added += op.text;
		else if (inBlock && /^\s+$/.test(op.text) && isChange(ops[k + 1])) {
			removed += op.text;
			added += op.text;
		} else {
			flush();
			const last = parts.at(-1);
			if (last?.kind === "same") last.text += op.text;
			else parts.push({ text: op.text, kind: "same" });
		}
	});
	flush();
	return parts;
}
