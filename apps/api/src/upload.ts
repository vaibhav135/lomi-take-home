import { createHash } from "node:crypto";
import type { MultipartFile, MultipartValue } from "@fastify/multipart";
import type { FastifyRequest } from "fastify";
import { HttpError } from "./http-error.js";

export const MAX_PDF_BYTES = 10 * 1024 * 1024;

export type PdfUpload = {
	pdf: Buffer;
	sha256: string;
	filename: string;
	fields: Record<string, string>;
};

/** Read a multipart upload (fields + one `file`) and make sure the file really is a PDF. */
export async function readPdfUpload(
	request: FastifyRequest,
): Promise<PdfUpload> {
	if (!request.isMultipart())
		throw new HttpError(
			400,
			"missing_file",
			"send multipart/form-data with a `file` field",
		);
	const body = (request.body ?? {}) as Record<
		string,
		MultipartFile | MultipartValue | undefined
	>;

	const fields: Record<string, string> = {};
	for (const [name, part] of Object.entries(body)) {
		if (part?.type === "field" && typeof part.value === "string")
			fields[name] = part.value;
	}
	const file = body.file;
	if (file?.type !== "file")
		throw new HttpError(400, "missing_file", "a PDF `file` field is required");

	const pdf = await file.toBuffer(); // throws past MAX_PDF_BYTES (mapped to 413 by the error handler)
	// Magic bytes, not the declared content type: the client controls the latter.
	if (pdf.subarray(0, 5).toString("latin1") !== "%PDF-") {
		throw new HttpError(400, "not_a_pdf", "the uploaded file is not a PDF");
	}
	return {
		pdf,
		sha256: createHash("sha256").update(pdf).digest("hex"),
		filename: file.filename,
		fields,
	};
}
