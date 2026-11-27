import type { RunInfo } from "@lomi/contracts";
import { LoaderCircle } from "lucide-react";
import { RUN_STATUS_LABEL } from "@/lib/labels";
import { cn } from "@/lib/utils";

const TONE: Record<RunInfo["status"], string> = {
	queued: "text-progress bg-progress/10",
	extracting: "text-progress bg-progress/10",
	extracted: "text-done bg-done/10",
	failed: "text-danger bg-danger/10",
	cancelled: "text-muted-foreground bg-muted",
};

export function StatusBadge({
	run,
	className,
}: {
	run: RunInfo | null;
	className?: string;
}) {
	if (!run) return null;
	const busy = run.status === "queued" || run.status === "extracting";
	return (
		<span
			className={cn(
				"inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium",
				TONE[run.status],
				className,
			)}
		>
			{busy && (
				<LoaderCircle
					aria-hidden
					className="size-3 animate-spin motion-reduce:animate-none"
				/>
			)}
			{RUN_STATUS_LABEL[run.status]}
		</span>
	);
}
