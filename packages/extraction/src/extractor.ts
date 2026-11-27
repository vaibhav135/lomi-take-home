import type { DocumentType, LlmFieldOutput } from "@lomi/domain";

export type ExtractionInput = { documentType: DocumentType; text: string };

/** Everything a run stores: the model's answer plus what is needed to debug it later. */
export type ExtractionResult = {
	output: Record<string, LlmFieldOutput>;
	model: string;
	/** The exact prompt sent (system + user), for the extraction_runs row. */
	prompt: string;
	/** The full API response, for the extraction_runs row. */
	rawResponse: unknown;
	usage: { inputTokens: number; outputTokens: number };
};

/** The worker depends on this, never on a provider SDK directly. */
export interface Extractor {
	extract(input: ExtractionInput): Promise<ExtractionResult>;
}
