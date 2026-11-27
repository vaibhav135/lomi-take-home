import { Link, useSearchParams } from "react-router";
import { FilterBar } from "@/components/FilterBar";
import { ReviewProgress } from "@/components/ReviewProgress";
import { StatusBadge } from "@/components/StatusBadge";
import { UploadDialog } from "@/components/UploadDialog";
import { Skeleton } from "@/components/ui/skeleton";
import { sortByAttention } from "@/lib/attention";
import {
	countBy,
	DOCUMENT_FILTERS,
	type DocumentFilter,
	matchesDocumentFilter,
	parseFilter,
} from "@/lib/filters";
import { DOCUMENT_TYPE_LABEL } from "@/lib/labels";
import { useDocuments } from "@/lib/queries";

const EMPTY: Record<Exclude<DocumentFilter, "all">, string> = {
	review: "Nothing to review right now.",
	progress: "No extractions running.",
	failed: "No failed or cancelled extractions.",
	done: "No fully reviewed documents yet.",
};

export function DocumentListPage() {
	const { data, error, isPending } = useDocuments();
	const [params, setParams] = useSearchParams();
	const filter = parseFilter(params.get("show"), DOCUMENT_FILTERS);
	const all = data ? sortByAttention(data) : [];
	const docs = all.filter((d) => matchesDocumentFilter(d, filter));
	const counts = countBy(all, DOCUMENT_FILTERS, matchesDocumentFilter);

	return (
		<div className="grid gap-6">
			<div className="flex items-center justify-between gap-4">
				<h1 className="text-2xl font-semibold tracking-tight">Documents</h1>
				<UploadDialog />
			</div>

			{isPending && <Skeleton className="h-40" />}
			{error && (
				<p className="text-danger">
					Could not load documents: {error.message}. Check that the API is
					running.
				</p>
			)}
			{data && all.length === 0 && (
				<p className="text-muted-foreground">
					No documents yet. Upload a PDF to start extracting and reviewing
					values.
				</p>
			)}

			{all.length > 0 && (
				<>
					<FilterBar
						label="Show documents"
						value={filter}
						onChange={(f) => setParams(f === "all" ? {} : { show: f })}
						options={[
							{ key: "all", label: "All", count: counts.all },
							{ key: "review", label: "To review", count: counts.review },
							{ key: "progress", label: "In progress", count: counts.progress },
							{ key: "failed", label: "Failed", count: counts.failed },
							{ key: "done", label: "Done", count: counts.done },
						]}
					/>
					{docs.length === 0 ? (
						<p className="text-muted-foreground">
							{filter !== "all" && EMPTY[filter]}
						</p>
					) : (
						<ul className="divide-y rounded-lg border">
							{docs.map((doc) => (
								<li key={doc.id}>
									<Link
										to={`/documents/${doc.id}`}
										className="flex flex-col gap-2 px-4 py-3 hover:bg-card sm:flex-row sm:items-center sm:justify-between"
									>
										<div className="min-w-0">
											<div className="truncate font-medium">{doc.title}</div>
											<div className="text-sm text-muted-foreground">
												{DOCUMENT_TYPE_LABEL[doc.type]}, version{" "}
												{doc.currentVersion.versionNo}
											</div>
										</div>
										<div className="flex items-center gap-4">
											<StatusBadge run={doc.currentVersion.run} />
											{doc.currentVersion.run?.status === "extracted" && (
												<ReviewProgress progress={doc.progress} />
											)}
										</div>
									</Link>
								</li>
							))}
						</ul>
					)}
				</>
			)}
		</div>
	);
}
