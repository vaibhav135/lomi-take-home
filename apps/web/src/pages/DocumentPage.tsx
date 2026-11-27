import type { DocumentDetail, ExtractedValue } from "@lomi/contracts";
import { ChevronLeft, RotateCw, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { DocumentText } from "@/components/DocumentText";
import { FilterBar } from "@/components/FilterBar";
import { ReviewProgress } from "@/components/ReviewProgress";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ValueRow } from "@/components/ValueRow";
import { ApiError } from "@/lib/api";
import { groupValues, isActive } from "@/lib/attention";
import {
	countBy,
	matchesValueFilter,
	parseFilter,
	VALUE_FILTERS,
	type ValueFilter,
} from "@/lib/filters";
import { fieldLabel } from "@/lib/format";
import { DOCUMENT_TYPE_LABEL } from "@/lib/labels";
import { useDocument, useDocumentActions } from "@/lib/queries";
import { cn } from "@/lib/utils";

export function DocumentPage() {
	const { id = "" } = useParams();
	const [params, setParams] = useSearchParams();
	// Version and filter live in the URL (refresh, back button, shareable links); each keeps the other.
	const setParam = (key: string, value: string | null) =>
		setParams((prev) => {
			const next = new URLSearchParams(prev);
			if (value === null) next.delete(key);
			else next.set(key, value);
			return next;
		});
	const versionNo = params.get("v") ? Number(params.get("v")) : undefined;
	const { data: doc, error, isPending } = useDocument(id, versionNo);

	if (isPending) return <Skeleton className="h-96" />;
	if (error || !doc) {
		const missing = error instanceof ApiError && error.status === 404;
		return (
			<div className="grid gap-3">
				<p className={missing ? "" : "text-danger"}>
					{missing
						? "This document or version does not exist."
						: `Could not load the document: ${error?.message}`}
				</p>
				<Link
					to="/"
					className="text-primary underline-offset-4 hover:underline"
				>
					Back to documents
				</Link>
			</div>
		);
	}
	return (
		<DocumentView
			key={`${doc.id}-${doc.version.versionNo}`}
			doc={doc}
			onVersion={(v) => setParam("v", v ? String(v) : null)}
			filter={parseFilter(params.get("show"), VALUE_FILTERS)}
			onFilter={(f) => setParam("show", f === "all" ? null : f)}
		/>
	);
}

function DocumentView({
	doc,
	onVersion,
	filter,
	onFilter,
}: {
	doc: DocumentDetail;
	onVersion: (v: number | null) => void;
	filter: ValueFilter;
	onFilter: (filter: ValueFilter) => void;
}) {
	const actions = useDocumentActions(doc.id);
	const fileInput = useRef<HTMLInputElement>(null);
	const isCurrent = doc.version.versionNo === doc.currentVersion.versionNo;
	const run = doc.version.run;
	const active = isActive(doc);
	const { needsReview, done } = groupValues(doc.version.values);
	const counts = countBy(doc.version.values, VALUE_FILTERS, matchesValueFilter);
	const filtered = doc.version.values.filter((v) =>
		matchesValueFilter(v, filter),
	);
	const hiddenIds = new Set(
		doc.version.values
			.filter((v) => !matchesValueFilter(v, filter))
			.map((v) => v.id),
	);
	const [selectedId, setSelectedId] = useState<string | null>(
		needsReview[0]?.id ?? done[0]?.id ?? null,
	);
	const [reviewing, setReviewing] = useState<string | null>(null);

	// Tell the reviewer when the extraction they started (upload, new version, retry) finishes.
	const previousStatus = useRef(run?.status);
	useEffect(() => {
		const before = previousStatus.current;
		previousStatus.current = run?.status;
		if (before !== "queued" && before !== "extracting") return;
		if (run?.status === "extracted") {
			const pending = doc.version.progress.pending;
			toast.success("Extraction finished", {
				description: pending
					? `${pending} value${pending === 1 ? "" : "s"} to review`
					: "Nothing new to review",
			});
		} else if (run?.status === "failed") {
			toast.error("Extraction failed", { description: run.error ?? undefined });
		}
	}, [run?.status, run?.error, doc.version.progress.pending]);

	const row = (v: ExtractedValue) => (
		<ValueRow
			key={v.id}
			value={v}
			selected={v.id === selectedId}
			onSelect={() => setSelectedId(v.id)}
			editable={isCurrent}
			saving={actions.review.isPending && reviewing === v.id}
			onReview={(body) => {
				setReviewing(v.id);
				// Resolves to whether it saved; the error itself is shown as a toast by the mutation.
				return actions.review
					.mutateAsync({ valueId: v.id, label: fieldLabel(v.field), body })
					.then(
						() => true,
						() => false,
					);
			}}
		/>
	);

	return (
		<div className="grid gap-6">
			<div className="grid gap-3">
				<Link
					to="/"
					className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
				>
					<ChevronLeft className="size-4" /> All documents
				</Link>
				<div className="flex flex-wrap items-start justify-between gap-4">
					<div className="min-w-0">
						<h1 className="text-2xl font-semibold tracking-tight">
							{doc.title}
						</h1>
						<div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
							<span>{DOCUMENT_TYPE_LABEL[doc.type]}</span>
							<VersionPicker doc={doc} onVersion={onVersion} />
							<StatusBadge run={run} />
							{run?.model && run.inputTokens !== null && (
								<span title="Model and tokens used by this extraction">
									{run.model}, {run.inputTokens.toLocaleString()} in /{" "}
									{(run.outputTokens ?? 0).toLocaleString()} out tokens
								</span>
							)}
						</div>
					</div>
					{isCurrent && (
						<div className="flex flex-wrap gap-2">
							{(run?.status === "failed" || run?.status === "cancelled") && (
								<Button
									variant="outline"
									onClick={() => actions.retry.mutate()}
									disabled={actions.retry.isPending}
								>
									<RotateCw className="size-4" /> Retry extraction
								</Button>
							)}
							{active ? (
								<Button
									variant="outline"
									onClick={() => actions.cancel.mutate()}
									disabled={actions.cancel.isPending}
								>
									<X className="size-4" /> Cancel extraction
								</Button>
							) : (
								<>
									<input
										ref={fileInput}
										type="file"
										accept="application/pdf"
										className="hidden"
										onChange={(e) => {
											const file = e.target.files?.[0];
											if (file) actions.uploadVersion.mutate(file);
											e.target.value = "";
										}}
									/>
									<Button
										variant="outline"
										onClick={() => fileInput.current?.click()}
										disabled={actions.uploadVersion.isPending}
									>
										<Upload className="size-4" /> Upload new version
									</Button>
								</>
							)}
						</div>
					)}
				</div>
			</div>

			{!isCurrent && (
				<Notice>
					You are viewing version {doc.version.versionNo}, which is read-only.{" "}
					<button
						type="button"
						className="font-medium text-primary hover:underline"
						onClick={() => onVersion(null)}
					>
						Go to version {doc.currentVersion.versionNo}
					</button>
				</Notice>
			)}
			{run && (run.status === "queued" || run.status === "extracting") && (
				<Notice tone="progress">
					{run.status === "queued"
						? "Waiting for a worker to start extraction."
						: "Extracting values with the LLM."}
					{run.attemptsMade > 1 && ` Attempt ${run.attemptsMade} of 3.`} This
					page updates on its own.
					{run.error && (
						<span className="mt-1 block text-muted-foreground">
							Last attempt failed: {run.error}
						</span>
					)}
				</Notice>
			)}
			{run?.status === "failed" && (
				<Notice tone="danger">
					Extraction failed
					{run.attemptsMade > 1 ? ` after ${run.attemptsMade} attempts` : ""}:{" "}
					{run.error ?? "unknown error"}
					{isCurrent && " Retry once the cause is fixed."}
				</Notice>
			)}
			{run?.status === "cancelled" && (
				<Notice>
					Extraction was cancelled. Retry it, or upload a new version.
				</Notice>
			)}

			{run?.status === "extracted" && (
				<>
					<div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
						<ReviewProgress progress={doc.version.progress} />
						<span>{doc.version.progress.carried_over} carried over</span>
						<span>{doc.version.progress.approved} approved</span>
						<span>{doc.version.progress.corrected} corrected</span>
					</div>

					<div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
						<div className="grid content-start gap-6">
							<FilterBar
								label="Show values"
								value={filter}
								onChange={onFilter}
								options={[
									{ key: "all", label: "All", count: counts.all },
									{ key: "review", label: "To review", count: counts.review },
									{
										key: "reviewed",
										label: "Reviewed",
										count: counts.reviewed,
									},
									{ key: "gaps", label: "Gaps", count: counts.gaps },
									// Only meaningful once there is a previous version to compare with.
									{
										key: "changed",
										label: "Changed",
										count: counts.changed,
										hidden: doc.version.versionNo === 1,
									},
								]}
							/>
							{filter !== "all" ? (
								filtered.length ? (
									<ul className="grid gap-2">{filtered.map(row)}</ul>
								) : (
									<p className="text-sm text-muted-foreground">
										{EMPTY[filter]}
									</p>
								)
							) : (
								<>
									<section className="grid gap-2">
										<h2 className="font-medium">
											Needs review ({needsReview.length})
										</h2>
										{needsReview.length ? (
											<ul className="grid gap-2">{needsReview.map(row)}</ul>
										) : (
											<p className="text-sm text-muted-foreground">
												{EMPTY.review}
											</p>
										)}
									</section>
									{done.length > 0 && (
										<section className="grid gap-2">
											<h2 className="font-medium text-muted-foreground">
												Done ({done.length})
											</h2>
											<ul className="grid gap-2">{done.map(row)}</ul>
										</section>
									)}
								</>
							)}
						</div>
						<section className="grid content-start gap-2 lg:sticky lg:top-6 lg:self-start">
							<h2 className="font-medium">
								Document text, version {doc.version.versionNo}
							</h2>
							{doc.version.parsedText ? (
								<DocumentText
									text={doc.version.parsedText}
									values={doc.version.values}
									selectedId={selectedId}
									dimmedIds={hiddenIds}
									onSelect={(id) => {
										setSelectedId(id);
										// Clicking a passage whose value is filtered out shows everything again.
										if (hiddenIds.has(id)) onFilter("all");
									}}
								/>
							) : (
								<p className="text-sm text-muted-foreground">
									No text was extracted from this PDF.
								</p>
							)}
						</section>
					</div>
				</>
			)}
		</div>
	);
}

const EMPTY: Record<Exclude<ValueFilter, "all">, string> = {
	review:
		"Nothing to review. Every value is approved, corrected or carried over.",
	reviewed: "Nothing reviewed yet.",
	gaps: "No gaps: every field was found in this version.",
	changed: "Nothing changed since the previous version.",
};

function VersionPicker({
	doc,
	onVersion,
}: {
	doc: DocumentDetail;
	onVersion: (v: number | null) => void;
}) {
	if (doc.versions.length < 2)
		return <span>Version {doc.version.versionNo}</span>;
	return (
		<fieldset className="inline-flex items-center gap-1">
			<legend className="sr-only">Versions</legend>
			{doc.versions.map((v) => (
				<button
					key={v.versionNo}
					type="button"
					onClick={() =>
						onVersion(
							v.versionNo === doc.currentVersion.versionNo ? null : v.versionNo,
						)
					}
					aria-current={
						v.versionNo === doc.version.versionNo ? "page" : undefined
					}
					className={cn(
						"rounded-md px-1.5 py-0.5",
						v.versionNo === doc.version.versionNo
							? "bg-secondary text-foreground"
							: "hover:text-foreground",
					)}
				>
					v{v.versionNo}
				</button>
			))}
		</fieldset>
	);
}

function Notice({
	tone,
	children,
}: {
	tone?: "progress" | "danger";
	children: React.ReactNode;
}) {
	return (
		<div
			className={cn(
				"rounded-lg border px-4 py-3 text-sm",
				tone === "progress" && "border-progress/30 bg-progress/5",
				tone === "danger" && "border-danger/40 bg-danger/5",
			)}
			role={tone === "danger" ? "alert" : "status"}
		>
			{children}
		</div>
	);
}
