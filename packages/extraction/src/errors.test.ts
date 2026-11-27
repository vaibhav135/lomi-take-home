import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { classifyError, ExtractionFailure } from "./errors.js";

const headers = new Headers();
const apiError = (status: number) =>
	Anthropic.APIError.generate(
		status,
		{ error: { message: `boom ${status}` } },
		undefined,
		headers,
	);

describe("classifyError", () => {
	it.each([400, 401, 403, 404, 413, 422])(
		"treats HTTP %i as permanent",
		(status) => {
			expect(classifyError(apiError(status)).retryable).toBe(false);
		},
	);

	it.each([408, 409, 429, 500, 529])(
		"treats HTTP %i as retryable",
		(status) => {
			expect(classifyError(apiError(status)).retryable).toBe(true);
		},
	);

	it("treats network errors and timeouts as retryable", () => {
		expect(
			classifyError(
				new Anthropic.APIConnectionError({ message: "socket hang up" }),
			).retryable,
		).toBe(true);
		expect(
			classifyError(new Anthropic.APIConnectionTimeoutError()).retryable,
		).toBe(true);
	});

	it("keeps the API's own message so the UI can show why (e.g. no credits)", () => {
		const failure = classifyError(
			Anthropic.APIError.generate(
				400,
				{
					error: {
						message:
							"Your credit balance is too low to access the Anthropic API.",
					},
				},
				undefined,
				headers,
			),
		);
		expect(failure.message).toBe(
			"LLM API 400: Your credit balance is too low to access the Anthropic API.",
		);
	});

	it("passes an ExtractionFailure through unchanged", () => {
		const original = new ExtractionFailure("no text layer", false);
		expect(classifyError(original)).toBe(original);
	});

	it("treats unknown errors as retryable, keeping the cause", () => {
		const cause = new Error("something odd");
		const failure = classifyError(cause);
		expect(failure.retryable).toBe(true);
		expect(failure.cause).toBe(cause);
	});
});
