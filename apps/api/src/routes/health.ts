import * as C from "@lomi/contracts";
import { sql } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { AppDeps } from "../app.js";

type Row = {
	queued: number;
	extracting: number;
	extracted: number;
	failed: number;
	cancelled: number;
	oldest_queued_age_seconds: number | null;
	extracted_last_hour: number;
	input_tokens_24h: number;
	output_tokens_24h: number;
};

export function healthRoutes({
	db,
	queueCounts,
}: AppDeps): FastifyPluginAsyncZod {
	return async (app) => {
		app.get(
			"/health/queue",
			{ schema: { response: { 200: C.QueueHealth } } },
			async () => {
				// One scan of extraction_runs, using FILTER to compute every number in the same pass.
				const [row] = await db.execute<Row>(sql`
				select
					count(*) filter (where status = 'queued')::int as queued,
					count(*) filter (where status = 'extracting')::int as extracting,
					count(*) filter (where status = 'extracted')::int as extracted,
					count(*) filter (where status = 'failed')::int as failed,
					count(*) filter (where status = 'cancelled')::int as cancelled,
					extract(epoch from now() - min(created_at) filter (where status = 'queued'))::float
						as oldest_queued_age_seconds,
					count(*) filter (where status = 'extracted' and finished_at > now() - interval '1 hour')::int
						as extracted_last_hour,
					coalesce(sum(input_tokens) filter (where finished_at > now() - interval '24 hours'), 0)::int
						as input_tokens_24h,
					coalesce(sum(output_tokens) filter (where finished_at > now() - interval '24 hours'), 0)::int
						as output_tokens_24h
				from extraction_runs
			`);

				// Redis being down must not take the endpoint down: that is exactly when you want to look at it.
				const redis = await queueCounts().then(
					(c) => ({ available: true as const, ...c }),
					(error: unknown) => ({
						available: false as const,
						error: error instanceof Error ? error.message : String(error),
					}),
				);

				return {
					postgres: {
						runs: {
							queued: row?.queued ?? 0,
							extracting: row?.extracting ?? 0,
							extracted: row?.extracted ?? 0,
							failed: row?.failed ?? 0,
							cancelled: row?.cancelled ?? 0,
						},
						oldestQueuedAgeSeconds: row?.oldest_queued_age_seconds ?? null,
						extractedLastHour: row?.extracted_last_hour ?? 0,
						tokensLast24h: {
							input: row?.input_tokens_24h ?? 0,
							output: row?.output_tokens_24h ?? 0,
						},
					},
					redis,
				};
			},
		);
	};
}
