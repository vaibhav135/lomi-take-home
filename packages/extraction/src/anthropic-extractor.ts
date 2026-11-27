import Anthropic from "@anthropic-ai/sdk";
import { jsonSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/json-schema";
import { FIELD_SPECS, type LlmFieldOutput } from "@lomi/domain";
import { classifyError, ExtractionFailure } from "./errors.js";
import type {
	ExtractionInput,
	ExtractionResult,
	Extractor,
} from "./extractor.js";
import {
	buildOutputSchema,
	buildUserPrompt,
	type RawFieldOutput,
	SYSTEM_PROMPT,
} from "./prompt.js";

/** Cheapest current model; provisional until the real-model comparison runs (see task.md). */
export const DEFAULT_MODEL = "claude-haiku-5-5";

export type AnthropicExtractorOptions = {
	model?: string;
	/** Injected in tests; by default a client that reads ANTHROPIC_API_KEY. */
	client?: Pick<Anthropic, "messages">;
};

export class AnthropicExtractor implements Extractor {
	readonly model: string;
	private readonly client: Pick<Anthropic, "messages">;

	constructor(options: AnthropicExtractorOptions = {}) {
		this.model = options.model || DEFAULT_MODEL;
		// maxRetries 0: BullMQ owns retries; SDK retries on top would multiply attempts invisibly.
		// 60s timeout (SDK default is 10 min): a hung call must not pin a worker slot; it surfaces as a retryable error.
		this.client =
			options.client ?? new Anthropic({ maxRetries: 0, timeout: 60_000 });
	}

	async extract({
		documentType,
		text,
	}: ExtractionInput): Promise<ExtractionResult> {
		const specs = FIELD_SPECS[documentType];
		const user = buildUserPrompt(documentType, specs, text);

		let response: Awaited<ReturnType<Anthropic["messages"]["parse"]>>;
		try {
			response = await this.client.messages.parse({
				model: this.model,
				max_tokens: 4000,
				system: SYSTEM_PROMPT,
				// transform: false sends our schema as written (it already fits structured outputs' subset).
				output_config: {
					effort: "low",
					format: jsonSchemaOutputFormat(buildOutputSchema(specs), {
						transform: false,
					}),
				},
				messages: [{ role: "user", content: user }],
			});
		} catch (error) {
			throw classifyError(error);
		}

		if (response.stop_reason === "refusal") {
			const category = response.stop_details?.category ?? "unspecified";
			throw new ExtractionFailure(
				`model refused the request (category: ${category})`,
				false,
			);
		}
		if (response.stop_reason === "max_tokens") {
			throw new ExtractionFailure(
				"model output was cut off (stop_reason max_tokens)",
				false,
			);
		}
		if (!response.parsed_output) {
			throw new ExtractionFailure(
				`model returned no structured output (stop_reason ${response.stop_reason})`,
				true,
			);
		}

		return {
			output: toLlmOutput(
				response.parsed_output as Record<string, RawFieldOutput>,
			),
			model: response.model,
			prompt: JSON.stringify({ system: SYSTEM_PROMPT, user }),
			rawResponse: response,
			usage: {
				inputTokens: response.usage.input_tokens,
				outputTokens: response.usage.output_tokens,
			},
		};
	}
}

/** found:false → nulls, so validation sees the same shape whatever the wire format is. */
function toLlmOutput(
	raw: Record<string, RawFieldOutput>,
): Record<string, LlmFieldOutput> {
	return Object.fromEntries(
		Object.entries(raw).map(([field, f]) => [
			field,
			f.found
				? { value: f.value, evidence: f.evidence, gap_reason: null }
				: {
						value: null,
						evidence: null,
						gap_reason: f.gap_reason.trim() || null,
					},
		]),
	);
}
