import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import type { Db } from "@lomi/db";
import { sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
	hasZodFastifySchemaValidationErrors,
	serializerCompiler,
	validatorCompiler,
	type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { HttpError } from "./http-error.js";
import { documentRoutes } from "./routes/documents.js";
import { healthRoutes } from "./routes/health.js";
import { valueRoutes } from "./routes/values.js";
import { MAX_PDF_BYTES } from "./upload.js";

/** How the API hands a run to the queue. Redis in production; a recorder in tests. */
export type Enqueue = (runId: string) => Promise<void>;

/** Queue job counts for /health/queue. BullMQ in production; a stub in tests. */
export type QueueCounts = () => Promise<{
	waiting: number;
	active: number;
	delayed: number;
	failed: number;
}>;

export type AppDeps = {
	db: Db;
	enqueue: Enqueue;
	queueCounts: QueueCounts;
	log?: boolean;
};

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
	const app = Fastify({
		logger: deps.log ?? false,
	}).withTypeProvider<ZodTypeProvider>();
	// Requests are validated against the shared contracts, and so are responses: drift fails loudly, here.
	app.setValidatorCompiler(validatorCompiler);
	app.setSerializerCompiler(serializerCompiler);

	await app.register(cors, { origin: true });
	await app.register(multipart, {
		attachFieldsToBody: true,
		limits: { fileSize: MAX_PDF_BYTES, files: 1 },
	});

	app.setErrorHandler((error, request, reply) => {
		if (error instanceof HttpError) {
			return reply
				.status(error.status)
				.send({ error: error.code, message: error.message, ...error.extra });
		}
		if (hasZodFastifySchemaValidationErrors(error)) {
			return reply
				.status(400)
				.send({ error: "invalid_request", message: error.message });
		}
		const e = error as { code?: string; statusCode?: number; message: string };
		if (e.code === "FST_REQ_FILE_TOO_LARGE") {
			return reply.status(413).send({
				error: "file_too_large",
				message: `PDFs are limited to ${MAX_PDF_BYTES / 1024 / 1024} MB`,
			});
		}
		if (e.statusCode && e.statusCode < 500) {
			return reply
				.status(e.statusCode)
				.send({ error: "bad_request", message: e.message });
		}
		request.log.error(error);
		return reply
			.status(500)
			.send({ error: "internal", message: "unexpected server error" });
	});
	app.setNotFoundHandler((request, reply) =>
		reply.status(404).send({
			error: "not_found",
			message: `${request.method} ${request.url} does not exist`,
		}),
	);

	app.get("/health", async () => {
		await deps.db.execute(sql`select 1`);
		return { ok: true };
	});
	await app.register(documentRoutes(deps));
	await app.register(valueRoutes(deps));
	await app.register(healthRoutes(deps));
	return app;
}
