import { wordDiff } from "@/lib/diff";

/** The new quote with the previous version's words struck through and the new ones marked. */
export function EvidenceDiff({
	before,
	after,
	previousVersion,
}: {
	before: string;
	after: string;
	previousVersion: number;
}) {
	// Key each part by where it starts in the combined text: stable, unlike an array index.
	let offset = 0;
	const parts = wordDiff(before, after).map((part) => {
		const key = `${part.kind}-${offset}`;
		offset += part.text.length;
		return { ...part, key };
	});
	return (
		<>
			<span className="sr-only">
				Evidence changed since version {previousVersion}. Before: {before}. Now:{" "}
				{after}.
			</span>
			<span aria-hidden>
				{parts.map((part) =>
					part.kind === "same" ? (
						<span key={part.key}>{part.text}</span>
					) : part.kind === "removed" ? (
						<del
							key={part.key}
							className="rounded-sm bg-danger/10 text-danger decoration-danger/70"
						>
							{part.text}
						</del>
					) : (
						<ins
							key={part.key}
							className="rounded-sm bg-done/15 text-foreground no-underline"
						>
							{part.text}
						</ins>
					),
				)}
			</span>
		</>
	);
}
