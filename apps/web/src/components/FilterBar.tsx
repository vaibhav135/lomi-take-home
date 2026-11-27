import { cn } from "@/lib/utils";

export type FilterOption<F extends string> = {
	key: F;
	label: string;
	count: number;
	hidden?: boolean;
};

/** Toggle buttons with counts. Empty filters stay visible (dimmed) so the bar does not jump while reviewing. */
export function FilterBar<F extends string>({
	label,
	options,
	value,
	onChange,
}: {
	label: string;
	options: FilterOption<F>[];
	value: F;
	onChange: (filter: F) => void;
}) {
	return (
		<fieldset className="flex flex-wrap gap-1.5">
			<legend className="sr-only">{label}</legend>
			{options
				.filter((o) => !o.hidden)
				.map((o) => {
					const active = o.key === value;
					return (
						<button
							key={o.key}
							type="button"
							aria-pressed={active}
							onClick={() => onChange(o.key)}
							className={cn(
								"inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-sm transition-colors",
								active
									? "border-primary/60 bg-primary/10 text-foreground"
									: "border-border text-muted-foreground hover:text-foreground",
								o.count === 0 && !active && "opacity-60",
							)}
						>
							{o.label}
							<span
								className={cn(
									"tabular-nums text-xs",
									active ? "text-primary" : "text-muted-foreground",
								)}
							>
								{o.count}
							</span>
						</button>
					);
				})}
		</fieldset>
	);
}
