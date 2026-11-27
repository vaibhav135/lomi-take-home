import { Link } from "react-router";
import { ReviewProgress } from "@/components/ReviewProgress";
import { StatusBadge } from "@/components/StatusBadge";
import { UploadDialog } from "@/components/UploadDialog";
import { Skeleton } from "@/components/ui/skeleton";
import { sortByAttention } from "@/lib/attention";
import { DOCUMENT_TYPE_LABEL } from "@/lib/labels";
import { useDocuments } from "@/lib/queries";

export function DocumentListPage() {
	const { data, error, isPending } = useDocuments();
	const docs = data ? sortByAttention(data) : [];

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
			{data && docs.length === 0 && (
				<p className="text-muted-foreground">
					No documents yet. Upload a PDF to start extracting and reviewing
					values.
				</p>
			)}

			{docs.length > 0 && (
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
		</div>
	);
}
