import * as C from "@lomi/contracts";
import {
	documents,
	documentVersions,
	extractedValues,
	reviews,
} from "@lomi/db";
import { checkValueFormat, isDocumentType } from "@lomi/domain";
import { eq, max } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { HttpError, notFound } from "../http-error.js";
import { getValueViews } from "../queries.js";

// Shape check only (any version/variant): an unknown id is a 404, not a validation error.
const Params = z.object({
	id: z
		.string()
		.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
});

export function valueRoutes({ db }: AppDeps): FastifyPluginAsyncZod {
	return async (app) => {
		app.post(
			"/values/:id/review",
			{
				schema: {
					params: Params,
					body: C.ReviewRequest,
					response: { 200: C.ExtractedValue },
				},
			},
			async (request) => {
				const { id } = request.params;
				const [value] = await db
					.select({
						value: extractedValues.value,
						fieldType: extractedValues.fieldType,
						versionId: extractedValues.versionId,
						versionNo: documentVersions.versionNo,
						documentId: documentVersions.documentId,
						documentType: documents.type,
					})
					.from(extractedValues)
					.innerJoin(
						documentVersions,
						eq(documentVersions.id, extractedValues.versionId),
					)
					.innerJoin(documents, eq(documents.id, documentVersions.documentId))
					.where(eq(extractedValues.id, id));
				if (!value || !isDocumentType(value.documentType))
					throw notFound(`value ${id}`);

				const [{ latest } = { latest: null }] = await db
					.select({ latest: max(documentVersions.versionNo) })
					.from(documentVersions)
					.where(eq(documentVersions.documentId, value.documentId));
				if (latest !== value.versionNo) {
					throw new HttpError(
						409,
						"not_current_version",
						`version ${latest} supersedes version ${value.versionNo}; review the current version`,
					);
				}

				const body = request.body;
				let review: typeof reviews.$inferInsert = {
					valueId: id,
					action: "approve",
					source: "human",
				};
				if (body.action === "correct") {
					const format = checkValueFormat(value.fieldType, body.value);
					if (!format.ok)
						throw new HttpError(400, "invalid_value", format.reason);
					// A "correction" that matches the extracted value changes nothing: record what it is, an approval.
					review =
						body.value === value.value
							? { ...review, note: body.note ?? null }
							: {
									...review,
									action: "correct",
									correctedValue: body.value,
									note: body.note ?? null,
								};
				}
				await db.insert(reviews).values(review);

				const views = await getValueViews(
					db,
					value.versionId,
					value.documentType,
				);
				const view = views.find((v) => v.id === id);
				if (!view) throw notFound(`value ${id}`);
				return view;
			},
		);
	};
}
