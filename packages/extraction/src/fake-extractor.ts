import { FIELD_SPECS, type LlmFieldOutput } from "@lomi/domain";
import type {
	ExtractionInput,
	ExtractionResult,
	Extractor,
} from "./extractor.js";
import { buildUserPrompt } from "./prompt.js";

/** Test double: answers from a function you provide (throw from it to simulate failures). Records every call. */
export class FakeExtractor implements Extractor {
	readonly calls: ExtractionInput[] = [];

	constructor(
		private readonly respond: (
			input: ExtractionInput,
		) =>
			| Record<string, LlmFieldOutput>
			| Promise<Record<string, LlmFieldOutput>>,
	) {}

	async extract(input: ExtractionInput): Promise<ExtractionResult> {
		this.calls.push(input);
		const output = await this.respond(input);
		return {
			output,
			model: "fake",
			prompt: JSON.stringify({
				user: buildUserPrompt(
					input.documentType,
					FIELD_SPECS[input.documentType],
					input.text,
				),
			}),
			rawResponse: { fake: true, output },
			usage: { inputTokens: 0, outputTokens: 0 },
		};
	}
}
