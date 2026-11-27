import type { DocumentType, ReviewRequest } from "@lomi/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "./api";
import { isActive } from "./attention";

/**
 * Polling, not streaming: status changes a few times per document over seconds, there is one
 * reviewer, and a poll needs no reconnect logic after a restart. It only runs while something is active.
 */
const POLL_MS = 2_000;

export function useDocuments() {
	return useQuery({
		queryKey: ["documents"],
		queryFn: api.listDocuments,
		refetchInterval: (q) => (q.state.data?.some(isActive) ? POLL_MS : false),
	});
}

export function useDocument(id: string, versionNo?: number) {
	return useQuery({
		queryKey: ["document", id, versionNo ?? "current"],
		queryFn: () => api.getDocument(id, versionNo),
		refetchInterval: (q) =>
			q.state.data && isActive(q.state.data) ? POLL_MS : false,
	});
}

/** After any change, refresh the list and every view of the document. */
function useInvalidate() {
	const client = useQueryClient();
	return (id?: string) =>
		Promise.all([
			client.invalidateQueries({ queryKey: ["documents"] }),
			id
				? client.invalidateQueries({ queryKey: ["document", id] })
				: Promise.resolve(),
		]);
}

/** API errors already carry a reviewer-readable message (e.g. why a 409 happened); show it as is. */
const failed = (action: string) => (error: Error) =>
	toast.error(`${action} failed`, { description: error.message });

export function useUpload() {
	const invalidate = useInvalidate();
	return useMutation({
		mutationFn: (input: { type: DocumentType; file: File; title?: string }) =>
			api.upload(input.type, input.file, input.title),
		onSuccess: ({ document: doc, created }) => {
			if (created) {
				toast.success(`Uploaded ${doc.title}`, {
					description: "Extracting values…",
				});
			} else {
				toast.info("Already uploaded", {
					description: `Opened the existing document: ${doc.title}`,
				});
			}
			return invalidate(doc.id);
		},
		// No toast on error: the upload dialog is open and shows the reason next to the form.
	});
}

export function useDocumentActions(id: string) {
	const invalidate = useInvalidate();
	return {
		uploadVersion: useMutation({
			mutationFn: (file: File) => api.uploadVersion(id, file),
			onSuccess: ({ document: doc, created }) => {
				const v = doc.currentVersion.versionNo;
				if (created) {
					toast.success(`Uploaded version ${v}`, {
						description: "Extracting values…",
					});
				} else {
					toast.info(`Same file as version ${v}`, {
						description: "Nothing new to extract.",
					});
				}
				return invalidate(id);
			},
			onError: failed("Upload"),
		}),
		retry: useMutation({
			mutationFn: () => api.retry(id),
			onSuccess: () => {
				toast.success("Extraction restarted");
				return invalidate(id);
			},
			onError: failed("Retry"),
		}),
		cancel: useMutation({
			mutationFn: () => api.cancel(id),
			onSuccess: () => {
				toast.success("Extraction cancelled");
				return invalidate(id);
			},
			onError: failed("Cancel"),
		}),
		review: useMutation({
			/** `label` is the field's display name, only used for the toast. */
			mutationFn: (input: {
				valueId: string;
				label: string;
				body: ReviewRequest;
			}) => api.review(input.valueId, input.body),
			onSuccess: (value, input) => {
				// Name the outcome the server recorded: a "correction" equal to the extracted value is an approval.
				toast.success(
					value.review?.action === "correct"
						? `Saved correction for ${input.label}`
						: `Approved ${input.label}`,
				);
				return invalidate(id);
			},
			onError: (error, input) =>
				toast.error(`Could not save ${input.label}`, {
					description: error.message,
				}),
		}),
	};
}
