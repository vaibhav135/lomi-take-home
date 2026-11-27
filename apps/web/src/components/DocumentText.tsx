import type { ExtractedValue } from "@lomi/contracts";
import { useEffect, useMemo, useRef } from "react";
import { needsReview } from "@/lib/attention";
import { segmentText } from "@/lib/segments";

type Props = {
	text: string;
	values: ExtractedValue[];
	selectedId: string | null;
	/** Values hidden by the current filter: their passages stay visible but fade. */
	dimmedIds?: Set<string>;
	onSelect: (valueId: string) => void;
};

/** The parsed document with every quote marked like a highlighter: yellow to review, green when settled. */
export function DocumentText({
	text,
	values,
	selectedId,
	dimmedIds,
	onSelect,
}: Props) {
	const container = useRef<HTMLDivElement>(null);
	const byId = useMemo(() => new Map(values.map((v) => [v.id, v])), [values]);
	const segments = useMemo(
		() =>
			segmentText(
				text,
				values.flatMap((v) => v.evidenceSpans.map((s) => ({ id: v.id, ...s }))),
			),
		[text, values],
	);

	useEffect(() => {
		if (!selectedId) return;
		const el = container.current?.querySelector(
			`[data-marks~="${CSS.escape(selectedId)}"]`,
		);
		const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)")
			.matches;
		el?.scrollIntoView({
			block: "center",
			behavior: smooth ? "smooth" : "auto",
		});
	}, [selectedId]);

	return (
		<div
			ref={container}
			className="max-h-[calc(100dvh-8rem)] overflow-y-auto rounded-lg border bg-card/40 p-5"
		>
			<p className="mx-auto w-fit max-w-full font-serif text-[0.95rem] leading-7 whitespace-pre-wrap">
				{segments.map((seg) => {
					if (seg.markIds.length === 0)
						return <span key={seg.start}>{seg.text}</span>;
					const first = byId.get(seg.markIds[0] as string);
					const tone =
						first && needsReview(first) ? "var(--review)" : "var(--done)";
					return (
						// biome-ignore lint/a11y/useKeyWithClickEvents: a mouse shortcut only; keyboard users select values in the value list, which drives the same highlight
						<mark
							key={seg.start}
							className="mark cursor-pointer text-inherit"
							data-marks={seg.markIds.join(" ")}
							data-selected={
								selectedId !== null && seg.markIds.includes(selectedId)
							}
							data-dimmed={seg.markIds.every((id) => dimmedIds?.has(id))}
							style={{ "--mark-color": tone } as React.CSSProperties}
							onClick={() => onSelect(seg.markIds[0] as string)}
						>
							{seg.text}
						</mark>
					);
				})}
			</p>
		</div>
	);
}
