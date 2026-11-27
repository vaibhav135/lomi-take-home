import type { Progress } from "@lomi/contracts";
import { cn } from "@/lib/utils";

/** One bar: green = settled (approved, corrected, carried over), yellow = still to review. */
export function ReviewProgress({
	progress,
	className,
}: {
	progress: Progress;
	className?: string;
}) {
	const done = progress.approved + progress.corrected + progress.carried_over;
	const total = done + progress.pending;
	return (
		<div className={cn("flex items-center gap-3", className)}>
			<div
				className="flex h-1.5 w-28 overflow-hidden rounded-full bg-secondary"
				role="img"
				aria-label={
					total ? `${done} of ${total} values reviewed` : "No values yet"
				}
			>
				<div
					className="bg-done"
					style={{ width: total ? `${(done / total) * 100}%` : 0 }}
				/>
				<div
					className="bg-review"
					style={{ width: total ? `${(progress.pending / total) * 100}%` : 0 }}
				/>
			</div>
			<span
				className={cn(
					"text-sm whitespace-nowrap",
					progress.pending
						? "text-foreground font-medium"
						: "text-muted-foreground",
				)}
			>
				{total === 0
					? "No values yet"
					: progress.pending
						? `${progress.pending} to review`
						: "All reviewed"}
			</span>
		</div>
	);
}
