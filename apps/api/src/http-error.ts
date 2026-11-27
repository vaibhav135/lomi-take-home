/** An expected failure with a stable `error` code for clients: `{ error, message, ...extra }`. */
export class HttpError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
		readonly extra: Record<string, unknown> = {},
	) {
		super(message);
	}
}

export const notFound = (what: string) =>
	new HttpError(404, "not_found", `${what} not found`);

/** Postgres SQLSTATE of a (possibly Drizzle-wrapped) driver error. */
export function pgCode(error: unknown): string | undefined {
	const e = error as { code?: string; cause?: { code?: string } };
	return e.cause?.code ?? e.code;
}
export const UNIQUE_VIOLATION = "23505";
