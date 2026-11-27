import type {
	DocumentDetail,
	DocumentSummary,
	DocumentType,
	ExtractedValue,
	ReviewRequest,
} from "@lomi/contracts";

/** Same path in dev (Vite proxy) and production (nginx): /api/* → the API with the prefix stripped. */
const BASE = "/api";

/** A non-2xx answer, carrying the API's stable error code and any extra fields (e.g. activeVersion on 409). */
export class ApiError extends Error {
	readonly status: number;
	readonly code: string;
	readonly body: Record<string, unknown>;

	constructor(
		status: number,
		code: string,
		message: string,
		body: Record<string, unknown>,
	) {
		super(message);
		this.status = status;
		this.code = code;
		this.body = body;
	}
}

async function request<T>(
	method: string,
	path: string,
	body?: unknown,
): Promise<T> {
	return (await requestWithStatus<T>(method, path, body)).data;
}

/** Like request, but also returns the status: uploads answer 202 when created, 200 when we already had the file. */
async function requestWithStatus<T>(
	method: string,
	path: string,
	body?: unknown,
): Promise<{ data: T; status: number }> {
	const init: RequestInit = { method };
	if (body instanceof FormData) init.body = body;
	else if (body !== undefined) {
		init.body = JSON.stringify(body);
		init.headers = { "content-type": "application/json" };
	}
	const res = await fetch(BASE + path, init);
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		throw new ApiError(
			res.status,
			data.error ?? "http_error",
			data.message ?? `Request failed (${res.status})`,
			data,
		);
	}
	return { data: data as T, status: res.status };
}

/** An upload's outcome: `created` is false when the same file was already there (nothing to extract). */
export type UploadResult = { document: DocumentSummary; created: boolean };
const uploadResult = ({
	data,
	status,
}: {
	data: DocumentSummary;
	status: number;
}): UploadResult => ({
	document: data,
	created: status === 202,
});

const pdfForm = (file: File, fields: Record<string, string> = {}) => {
	const form = new FormData();
	for (const [k, v] of Object.entries(fields)) form.append(k, v);
	form.append("file", file); // after the fields, so the server sees them first
	return form;
};

export const api = {
	listDocuments: () => request<DocumentSummary[]>("GET", "/documents"),
	getDocument: (id: string, versionNo?: number) =>
		request<DocumentDetail>(
			"GET",
			versionNo ? `/documents/${id}/versions/${versionNo}` : `/documents/${id}`,
		),
	upload: (type: DocumentType, file: File, title?: string) =>
		requestWithStatus<DocumentSummary>(
			"POST",
			"/documents",
			pdfForm(file, { type, ...(title ? { title } : {}) }),
		).then(uploadResult),
	uploadVersion: (id: string, file: File) =>
		requestWithStatus<DocumentSummary>(
			"POST",
			`/documents/${id}/versions`,
			pdfForm(file),
		).then(uploadResult),
	review: (valueId: string, body: ReviewRequest) =>
		request<ExtractedValue>("POST", `/values/${valueId}/review`, body),
	retry: (id: string) =>
		request<DocumentSummary>("POST", `/documents/${id}/retry`),
	cancel: (id: string) =>
		request<DocumentSummary>("POST", `/documents/${id}/cancel`),
};
