import type { DocumentType, ReviewRequest } from "@lomi/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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

export function useUpload() {
	const invalidate = useInvalidate();
	return useMutation({
		mutationFn: (input: { type: DocumentType; file: File; title?: string }) =>
			api.upload(input.type, input.file, input.title),
		onSuccess: (doc) => invalidate(doc.id),
	});
}

export function useDocumentActions(id: string) {
	const invalidate = useInvalidate();
	const onSuccess = () => invalidate(id);
	return {
		uploadVersion: useMutation({
			mutationFn: (file: File) => api.uploadVersion(id, file),
			onSuccess,
		}),
		retry: useMutation({ mutationFn: () => api.retry(id), onSuccess }),
		cancel: useMutation({ mutationFn: () => api.cancel(id), onSuccess }),
		review: useMutation({
			mutationFn: (input: { valueId: string; body: ReviewRequest }) =>
				api.review(input.valueId, input.body),
			onSuccess,
		}),
	};
}
