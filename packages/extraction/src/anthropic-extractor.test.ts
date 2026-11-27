import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { AnthropicExtractor, DEFAULT_MODEL } from "./anthropic-extractor.js";
import { ExtractionFailure } from "./errors.js";
import { SYSTEM_PROMPT } from "./prompt.js";

/** What the model returns (union-free schema). */
const RAW = {
	invoice_number: {
		found: true,
		value: "INV-1",
		evidence: "Invoice Number: INV-1",
		gap_reason: "",
	},
	issue_date: {
		found: false,
		value: "",
		evidence: "",
		gap_reason: "not stated",
	},
	due_date: { found: false, value: "", evidence: "", gap_reason: "" },
	vendor_name: {
		found: false,
		value: "",
		evidence: "",
		gap_reason: "not stated",
	},
	total_amount: {
		found: false,
		value: "",
		evidence: "",
		gap_reason: "not stated",
	},
};
/** What the extractor hands to validation (nulls for gaps). */
const OUTPUT = {
	invoice_number: {
		value: "INV-1",
		evidence: "Invoice Number: INV-1",
		gap_reason: null,
	},
	issue_date: { value: null, evidence: null, gap_reason: "not stated" },
	due_date: { value: null, evidence: null, gap_reason: null },
	vendor_name: { value: null, evidence: null, gap_reason: "not stated" },
	total_amount: { value: null, evidence: null, gap_reason: "not stated" },
};

function stubClient(response: Partial<Record<string, unknown>> | Error) {
	const parse = vi.fn(async (_params: unknown) => {
		if (response instanceof Error) throw response;
		return {
			id: "msg_1",
			model: DEFAULT_MODEL,
			stop_reason: "end_turn",
			stop_details: null,
			usage: { input_tokens: 812, output_tokens: 240 },
			parsed_output: RAW,
			...response,
		};
	});
	return {
		client: { messages: { parse } } as unknown as Pick<Anthropic, "messages">,
		parse,
	};
}

const INPUT = {
	documentType: "invoice" as const,
	text: "Invoice Number: INV-1",
};

describe("AnthropicExtractor", () => {
	it("defaults to Haiku 5.5 and allows an override", () => {
		expect(
			new AnthropicExtractor({ client: stubClient({}).client }).model,
		).toBe("claude-haiku-5-5");
		expect(
			new AnthropicExtractor({
				client: stubClient({}).client,
				model: "claude-sonnet-5-5",
			}).model,
		).toBe("claude-sonnet-5-5");
	});

	it("sends system prompt, document, low effort and a strict output schema", async () => {
		const { client, parse } = stubClient({});
		await new AnthropicExtractor({ client }).extract(INPUT);
		const params = parse.mock.calls[0]?.[0] as {
			model: string;
			system: string;
			messages: { content: string }[];
			output_config: {
				effort: string;
				format: { type: string; schema: { required: string[] } };
			};
		};
		expect(params.model).toBe(DEFAULT_MODEL);
		expect(params.system).toBe(SYSTEM_PROMPT);
		expect(params.messages[0]?.content).toContain("Invoice Number: INV-1");
		expect(params.output_config.effort).toBe("low");
		expect(params.output_config.format.type).toBe("json_schema");
		expect(params.output_config.format.schema.required).toContain(
			"total_amount",
		);
	});

	it("maps found:false to null value/evidence (and an empty gap_reason to null)", async () => {
		const result = await new AnthropicExtractor({
			client: stubClient({}).client,
		}).extract(INPUT);
		expect(result.output.due_date).toEqual({
			value: null,
			evidence: null,
			gap_reason: null,
		});
	});

	it("returns the output plus everything a run stores for debugging", async () => {
		const result = await new AnthropicExtractor({
			client: stubClient({}).client,
		}).extract(INPUT);
		expect(result.output).toEqual(OUTPUT);
		expect(result.model).toBe(DEFAULT_MODEL);
		expect(result.usage).toEqual({ inputTokens: 812, outputTokens: 240 });
		expect(JSON.parse(result.prompt)).toMatchObject({ system: SYSTEM_PROMPT });
		expect(result.rawResponse).toMatchObject({ id: "msg_1" });
	});

	it("fails permanently on a refusal, naming the category", async () => {
		const { client } = stubClient({
			stop_reason: "refusal",
			stop_details: { category: "cyber" },
			parsed_output: null,
		});
		const error = await new AnthropicExtractor({ client })
			.extract(INPUT)
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ExtractionFailure);
		expect(error).toMatchObject({
			retryable: false,
			message: expect.stringContaining("cyber"),
		});
	});

	it("fails permanently when the output was cut off by max_tokens", async () => {
		const { client } = stubClient({
			stop_reason: "max_tokens",
			parsed_output: null,
		});
		const error = await new AnthropicExtractor({ client })
			.extract(INPUT)
			.catch((e: unknown) => e);
		expect(error).toMatchObject({
			retryable: false,
			message: expect.stringContaining("max_tokens"),
		});
	});

	it("classifies SDK errors (e.g. a 429 is retryable)", async () => {
		const { default: SDK } = await import("@anthropic-ai/sdk");
		const { client } = stubClient(
			SDK.APIError.generate(
				429,
				{ error: { message: "slow down" } },
				undefined,
				new Headers(),
			),
		);
		const error = await new AnthropicExtractor({ client })
			.extract(INPUT)
			.catch((e: unknown) => e);
		expect(error).toMatchObject({ retryable: true });
	});
});
