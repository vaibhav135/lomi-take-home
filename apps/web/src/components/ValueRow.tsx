import type { ExtractedValue, ReviewRequest } from "@lomi/contracts";
import { normaliseInput } from "@lomi/domain";
import { Check, Pencil } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { displayValue, fieldLabel } from "@/lib/format";
import { carryOverLabel } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { EvidenceDiff } from "./EvidenceDiff";

const STATUS: Record<
	ExtractedValue["status"],
	{ label: string; className: string }
> = {
	pending: { label: "To review", className: "text-review" },
	approved: { label: "Approved", className: "text-done" },
	corrected: { label: "Corrected", className: "text-done" },
	carried_over: { label: "Carried over", className: "text-done" },
};

type Props = {
	value: ExtractedValue;
	selected: boolean;
	onSelect: () => void;
	/** False when viewing an earlier version: history is read-only. */
	editable: boolean;
	/** Resolves true when saved (failures are reported as toasts). */
	onReview: (body: ReviewRequest) => Promise<boolean>;
	saving: boolean;
};

export function ValueRow({
	value: v,
	selected,
	onSelect,
	editable,
	onReview,
	saving,
}: Props) {
	const [editing, setEditing] = useState(false);
	const shown = displayValue(v.fieldType, v.effectiveValue);
	const isGap = v.effectiveValue === null;
	const ambiguous = v.evidenceSpans.length > 1;
	// Show what changed in the evidence when that is why the value is back for review.
	const showDiff =
		v.carryOverReason === "value_changed" ||
		v.carryOverReason === "evidence_changed";
	const status = STATUS[v.status];
	const prevReview = v.previous?.review;

	return (
		<li
			className={cn(
				"group rounded-lg border bg-card/40 transition-colors",
				selected
					? "border-primary/60 bg-card"
					: "border-transparent hover:border-border",
			)}
		>
			<button
				type="button"
				onClick={onSelect}
				className="w-full px-4 pt-3 pb-2 text-left"
				aria-pressed={selected}
			>
				<div className="flex items-baseline justify-between gap-3">
					<span className="text-sm text-muted-foreground">
						{fieldLabel(v.field)}
					</span>
					<span className={cn("text-xs font-medium", status.className)}>
						{status.label}
					</span>
				</div>

				<div
					className={cn("mt-0.5 text-lg font-medium", isGap && "text-danger")}
				>
					{isGap ? "Not found" : shown}
				</div>

				{v.review?.action === "correct" && (
					<div className="text-sm text-muted-foreground">
						Extracted as {displayValue(v.fieldType, v.value) ?? "nothing (gap)"}
					</div>
				)}

				{v.carryOverReason && v.previous && (
					<div className="mt-1 text-sm text-changed">
						{carryOverLabel(v.carryOverReason, v.previous.versionNo)}
						{v.carryOverReason === "value_changed" && (
							<span className="text-muted-foreground">
								{". "}Was{" "}
								{displayValue(v.fieldType, v.previous.value) ?? "not found"}
								{prevReview &&
									`, ${prevReview.action === "correct" ? "corrected" : "approved"} in v${v.previous.versionNo}`}
							</span>
						)}
					</div>
				)}
				{v.status === "carried_over" && v.review?.source === "carried_over" && (
					<div className="mt-1 text-sm text-muted-foreground">
						Evidence unchanged, review kept from the previous version
					</div>
				)}

				{isGap ? (
					<p className="mt-2 text-sm text-muted-foreground">{v.gapReason}</p>
				) : (
					v.evidenceQuote && (
						<blockquote className="mt-2 border-l-2 pl-3 font-serif text-[0.95rem] text-muted-foreground">
							{showDiff && v.previous?.evidenceQuote ? (
								<EvidenceDiff
									before={v.previous.evidenceQuote}
									after={v.evidenceQuote}
									previousVersion={v.previous.versionNo}
								/>
							) : (
								v.evidenceQuote
							)}
							{ambiguous && (
								<span className="mt-1 block font-sans text-xs text-danger">
									Appears {v.evidenceSpans.length} times in the document. Check
									which one the value comes from.
								</span>
							)}
						</blockquote>
					)
				)}

				{v.review?.note && (
					<p className="mt-2 text-sm">Note: {v.review.note}</p>
				)}
			</button>

			{editable && !editing && (
				<div className="flex gap-2 px-4 pb-3">
					{v.status === "pending" && !isGap && (
						<Button
							size="sm"
							onClick={() => onReview({ action: "approve" })}
							disabled={saving}
						>
							<Check className="size-4" /> Approve
						</Button>
					)}
					<Button
						size="sm"
						variant={v.status === "pending" ? "outline" : "ghost"}
						onClick={() => setEditing(true)}
						disabled={saving}
					>
						<Pencil className="size-4" /> {isGap ? "Fill in value" : "Correct"}
					</Button>
				</div>
			)}
			{editing && (
				<CorrectForm
					value={v}
					saving={saving}
					onCancel={() => setEditing(false)}
					onSave={async (body) => {
						if (await onReview(body)) setEditing(false);
					}}
				/>
			)}
		</li>
	);
}

const HINT: Record<ExtractedValue["fieldType"], string> = {
	string: "As written in the document",
	date: "YYYY-MM-DD",
	money: "Amount, e.g. 1985 or $1,985.50",
	number: "Number, e.g. 24",
	percent: "Percentage, e.g. 4.2 or 4.2%",
};

function CorrectForm({
	value: v,
	saving,
	onCancel,
	onSave,
}: {
	value: ExtractedValue;
	saving: boolean;
	onCancel: () => void;
	onSave: (body: ReviewRequest) => Promise<void>;
}) {
	const [text, setText] = useState(v.effectiveValue ?? "");
	const [note, setNote] = useState("");
	const ids = { value: useId(), hint: useId(), note: useId() };
	// Accept what people type ($1,985 / 4.2%), save the canonical form, and show it before saving.
	const format = text.trim() ? normaliseInput(v.fieldType, text) : null;
	const hint = !format
		? HINT[v.fieldType]
		: format.ok
			? `Will be saved as ${displayValue(v.fieldType, format.value)}`
			: `${format.reason.replace(/^\w+: /, "")}. ${HINT[v.fieldType]}`;

	async function submit(e: FormEvent) {
		e.preventDefault();
		if (!format?.ok) return;
		await onSave({
			action: "correct",
			value: format.value,
			...(note.trim() ? { note: note.trim() } : {}),
		});
	}

	return (
		<form onSubmit={submit} className="grid gap-2 border-t px-4 py-3">
			<div className="grid gap-1 text-sm">
				<label htmlFor={ids.value} className="font-medium">
					Correct value
				</label>
				<Input
					id={ids.value}
					aria-describedby={ids.hint}
					type={v.fieldType === "date" ? "date" : "text"}
					inputMode={
						v.fieldType === "string" || v.fieldType === "date"
							? undefined
							: "decimal"
					}
					value={text}
					onChange={(e) => setText(e.target.value)}
					aria-invalid={format ? !format.ok : undefined}
					autoFocus
				/>
				<span
					id={ids.hint}
					className={cn(
						"text-xs",
						format && !format.ok ? "text-danger" : "text-muted-foreground",
					)}
				>
					{hint}
				</span>
			</div>
			<div className="grid gap-1 text-sm">
				<label htmlFor={ids.note} className="font-medium">
					Note{" "}
					<span className="font-normal text-muted-foreground">(optional)</span>
				</label>
				<Textarea
					id={ids.note}
					value={note}
					onChange={(e) => setNote(e.target.value)}
					rows={2}
				/>
			</div>
			<div className="flex gap-2">
				<Button size="sm" type="submit" disabled={!format?.ok || saving}>
					{saving ? "Saving…" : "Save correction"}
				</Button>
				<Button size="sm" type="button" variant="ghost" onClick={onCancel}>
					Cancel
				</Button>
			</div>
		</form>
	);
}
