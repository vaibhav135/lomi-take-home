import Anthropic from "@anthropic-ai/sdk";

/**
 * An extraction failure the worker can act on: `retryable` decides whether BullMQ
 * tries again (rate limit, overload, network) or the run fails at once (bad key,
 * no credits, unparseable PDF, refusal).
 */
export class ExtractionFailure extends Error {
	constructor(
		message: string,
		readonly retryable: boolean,
		options?: { cause?: unknown },
	) {
		super(message, options);
		this.name = "ExtractionFailure";
	}
}

/** Statuses worth retrying: timeout, conflict, rate limit, and any server error (incl. 529 overloaded). */
const RETRYABLE_STATUS = (status: number) =>
	status === 408 || status === 409 || status === 429 || status >= 500;

/** Map any thrown error (SDK, parser, ours) to an ExtractionFailure. */
export function classifyError(error: unknown): ExtractionFailure {
	if (error instanceof ExtractionFailure) return error;
	// Connection errors extend APIError with no status, so check them first.
	if (error instanceof Anthropic.APIConnectionError) {
		return new ExtractionFailure(
			`LLM connection failed: ${error.message}`,
			true,
			{ cause: error },
		);
	}
	if (error instanceof Anthropic.APIError && typeof error.status === "number") {
		return new ExtractionFailure(
			`LLM API ${error.status}: ${error.message}`,
			RETRYABLE_STATUS(error.status),
			{
				cause: error,
			},
		);
	}
	// Unknown (a bug, a transient parse hiccup): retry; BullMQ's attempt limit bounds the cost.
	const message = error instanceof Error ? error.message : String(error);
	return new ExtractionFailure(message, true, { cause: error });
}
