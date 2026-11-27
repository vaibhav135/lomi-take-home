import { randomUUID } from "node:crypto";
import * as C from "@lomi/contracts";
import { documents, documentVersions, extractionRuns } from "@lomi/db";
import { isDocumentType } from "@lomi/domain";
import { and, desc, eq, inArray, max, sql } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import {
	HttpError,
	notFound,
	pgCode,
	UNIQUE_VIOLATION,
} from "../http-error.js";
import {
	getDocumentDetail,
	getDocumentSummary,
	listDocuments,
} from "../queries.js";
import { readPdfUpload } from "../upload.js";

const Params = z.object({ id: z.string().min(1) });

/** `.returning()` on a single-row insert always yields a row; say so loudly if it ever does not. */
function one<T>(row: T | undefined): T {
	if (row === undefined) throw new Error("insert returned no row");
	return row;
}
const ACTIVE = ["queued", "extracting"] as const;

export function documentRoutes({
	db,
	enqueue,
}: AppDeps): FastifyPluginAsyncZod {
	return async (app) => {
		/** Enqueue after commit. If Redis is down the run stays queued in Postgres and the reconciler enqueues it. */
		async function tryEnqueue(runId: string) {
			try {
				await enqueue(runId);
			} catch (error) {
				app.log.warn(
					{ runId, err: error },
					"enqueue failed; the reconciler will pick the run up",
				);
			}
		}

		app.post(
			"/documents",
			{
				schema: {
					response: { 200: C.DocumentSummary, 202: C.DocumentSummary },
				},
			},
			async (request, reply) => {
				const upload = await readPdfUpload(request);
				const type = upload.fields.type?.trim() ?? "";
				if (!isDocumentType(type)) {
					throw new HttpError(
						400,
						"invalid_type",
						`type must be one of: ${C.DocumentType.options.join(", ")}`,
					);
				}
				// Same bytes, same type: it is the document we already have. 200 (not 202) tells the
				// client nothing new was created and nothing will be extracted.
				const [existing] = await db
					.select({ id: documents.id })
					.from(documentVersions)
					.innerJoin(documents, eq(documents.id, documentVersions.documentId))
					.where(
						and(
							eq(documentVersions.fileSha256, upload.sha256),
							eq(documents.type, type),
						),
					)
					.orderBy(documentVersions.createdAt)
					.limit(1);
				if (existing) {
					return reply
						.status(200)
						.send(await getDocumentSummary(db, existing.id));
				}
				const id = `doc-${randomUUID()}`;
				const runId = await db.transaction(async (tx) => {
					await tx.insert(documents).values({
						id,
						type,
						title: upload.fields.title?.trim() || upload.filename,
					});
					const [version] = await tx
						.insert(documentVersions)
						.values({
							documentId: id,
							versionNo: 1,
							fileSha256: upload.sha256,
							pdf: upload.pdf,
						})
						.returning({ id: documentVersions.id });
					const [run] = await tx
						.insert(extractionRuns)
						.values({ versionId: one(version).id, documentId: id })
						.returning({ id: extractionRuns.id });
					return one(run).id;
				});
				await tryEnqueue(runId);
				return reply.status(202).send(await getDocumentSummary(db, id));
			},
		);

		app.post(
			"/documents/:id/versions",
			{
				schema: {
					params: Params,
					response: { 200: C.DocumentSummary, 202: C.DocumentSummary },
				},
			},
			async (request, reply) => {
				const { id } = request.params;
				const [doc] = await db
					.select({ id: documents.id })
					.from(documents)
					.where(eq(documents.id, id));
				if (!doc) throw notFound(`document ${id}`);
				const upload = await readPdfUpload(request);

				// Same bytes as the current version: nothing to extract. Checked before the 409 on purpose,
				// so a double-clicked upload mid-extraction is "already have it", not an error.
				const [current] = await db
					.select({ sha: documentVersions.fileSha256 })
					.from(documentVersions)
					.where(eq(documentVersions.documentId, id))
					.orderBy(desc(documentVersions.versionNo))
					.limit(1);
				if (current?.sha === upload.sha256) {
					return reply.status(200).send(await getDocumentSummary(db, id));
				}

				let runId: string;
				try {
					runId = await db.transaction(async (tx) => {
						const [{ latest } = { latest: 0 }] = await tx
							.select({ latest: max(documentVersions.versionNo) })
							.from(documentVersions)
							.where(eq(documentVersions.documentId, id));
						const [version] = await tx
							.insert(documentVersions)
							.values({
								documentId: id,
								versionNo: (latest ?? 0) + 1,
								fileSha256: upload.sha256,
								pdf: upload.pdf,
							})
							.returning({ id: documentVersions.id });
						// The partial unique index one_active_run_per_document rejects this while another run is active.
						const [run] = await tx
							.insert(extractionRuns)
							.values({ versionId: one(version).id, documentId: id })
							.returning({ id: extractionRuns.id });
						return one(run).id;
					});
				} catch (error) {
					if (pgCode(error) !== UNIQUE_VIOLATION) throw error;
					throw await inProgressConflict(id);
				}
				await tryEnqueue(runId);
				return reply.status(202).send(await getDocumentSummary(db, id));
			},
		);

		/** Postgres refused the insert: explain which run is in the way and how to clear it. */
		async function inProgressConflict(documentId: string) {
			const [active] = await db
				.select({
					status: extractionRuns.status,
					versionNo: documentVersions.versionNo,
				})
				.from(extractionRuns)
				.innerJoin(
					documentVersions,
					eq(documentVersions.id, extractionRuns.versionId),
				)
				.where(
					and(
						eq(extractionRuns.documentId, documentId),
						inArray(extractionRuns.status, [...ACTIVE]),
					),
				);
			if (!active)
				return new HttpError(
					409,
					"version_conflict",
					"another upload created this version at the same moment; retry",
				);
			return new HttpError(
				409,
				"extraction_in_progress",
				`version ${active.versionNo} is still ${active.status}; wait for it or cancel it before uploading a new version`,
				{
					activeVersion: active.versionNo,
					runStatus: active.status,
					cancelUrl: `/documents/${documentId}/cancel`,
				},
			);
		}

		app.get(
			"/documents",
			{ schema: { response: { 200: z.array(C.DocumentSummary) } } },
			() => listDocuments(db),
		);

		app.get(
			"/documents/:id",
			{ schema: { params: Params, response: { 200: C.DocumentDetail } } },
			(request) => getDocumentDetail(db, request.params.id),
		);

		app.get(
			"/documents/:id/versions/:versionNo",
			{
				schema: {
					params: Params.extend({
						versionNo: z.coerce.number().int().positive(),
					}),
					response: { 200: C.DocumentDetail },
				},
			},
			(request) =>
				getDocumentDetail(db, request.params.id, request.params.versionNo),
		);

		app.get(
			"/documents/:id/progress",
			{
				schema: {
					params: Params,
					response: {
						200: C.Progress.extend({
							versionNo: z.number().int(),
							status: C.RunStatus.nullable(),
						}),
					},
				},
			},
			async (request) => {
				const summary = await getDocumentSummary(db, request.params.id);
				return {
					versionNo: summary.currentVersion.versionNo,
					status: summary.currentVersion.run?.status ?? null,
					...summary.progress,
				};
			},
		);

		app.post(
			"/documents/:id/retry",
			{ schema: { params: Params, response: { 202: C.DocumentSummary } } },
			async (request, reply) => {
				const { id } = request.params;
				const [latest] = await db
					.select({
						versionId: extractionRuns.versionId,
						status: extractionRuns.status,
					})
					.from(extractionRuns)
					.innerJoin(
						documentVersions,
						eq(documentVersions.id, extractionRuns.versionId),
					)
					.where(eq(extractionRuns.documentId, id))
					.orderBy(
						desc(documentVersions.versionNo),
						desc(extractionRuns.createdAt),
					)
					.limit(1);
				if (!latest) throw notFound(`document ${id}`);
				if (latest.status !== "failed" && latest.status !== "cancelled") {
					throw new HttpError(
						409,
						"not_retryable",
						`the current run is ${latest.status}; only failed or cancelled runs can be retried`,
						{
							runStatus: latest.status,
						},
					);
				}
				let runId: string;
				try {
					// A new run (not a reset): every attempt keeps its own prompt, response and error.
					const [run] = await db
						.insert(extractionRuns)
						.values({ versionId: latest.versionId, documentId: id })
						.returning({ id: extractionRuns.id });
					runId = one(run).id;
				} catch (error) {
					if (pgCode(error) !== UNIQUE_VIOLATION) throw error;
					throw new HttpError(
						409,
						"not_retryable",
						"a retry is already queued",
					);
				}
				await tryEnqueue(runId);
				return reply.status(202).send(await getDocumentSummary(db, id));
			},
		);

		app.post(
			"/documents/:id/cancel",
			{ schema: { params: Params, response: { 200: C.DocumentSummary } } },
			async (request) => {
				const { id } = request.params;
				// Idempotent: nothing active means there is nothing to cancel. The worker's ownership check discards
				// any result that arrives later; the Redis job (if any) finds the run cancelled and does nothing.
				await db
					.update(extractionRuns)
					.set({ status: "cancelled", finishedAt: sql`now()` })
					.where(
						and(
							eq(extractionRuns.documentId, id),
							inArray(extractionRuns.status, [...ACTIVE]),
						),
					);
				return getDocumentSummary(db, id);
			},
		);
	};
}
