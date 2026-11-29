import { createGoogleGenerativeAI, google } from "@ai-sdk/google";
import { generateText } from "ai";
import { getCredential } from "../../secrets";
import { API_PROVIDER_MAX_OUTPUT_TOKENS, configuredWhen, reportedWebQueries, warnIfOutputCapped } from "../config";
import type {
	Provider,
	ProviderOptions,
	ScrapeResult,
	StructuredResearchOptions,
	StructuredResearchResult,
} from "../types";
import { structuredResearch } from "./ai-sdk";
import { nonEmptyStrings, sanitizeForJson } from "./scrape-shared";

const DEFAULT_RESEARCH_MODEL = "gemini-3.5-flash";

function getGoogleLanguageModel(model: string) {
	const apiKey = getCredential("GOOGLE_GENERATIVE_AI_API_KEY");
	return apiKey ? createGoogleGenerativeAI({ apiKey })(model) : google(model);
}

const GROUNDING_REDIRECT_HOST = "vertexaisearch.cloud.google.com";

/**
 * Gemini cites through a Google redirect, which would make every citation's
 * domain Google's. Follow it once; failing that, the source title is the domain.
 */
async function resolveGroundingUrl(url: string, title?: string): Promise<string> {
	try {
		if (new URL(url).hostname !== GROUNDING_REDIRECT_HOST) return url;
	} catch {
		return url;
	}
	try {
		const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000) });
		const location = res.headers.get("location");
		if (location?.startsWith("http")) return location;
	} catch {
		// Fall through to the title.
	}
	return title?.includes(".") ? `https://${title}` : url;
}

async function runGoogle(prompt: string, model: string, options?: ProviderOptions): Promise<ScrapeResult> {
	const webSearch = options?.webSearch === true;

	const result = await generateText({
		model: getGoogleLanguageModel(model),
		prompt,
		maxOutputTokens: API_PROVIDER_MAX_OUTPUT_TOKENS["google-api"],
		...(webSearch ? { tools: { google_search: google.tools.googleSearch({}) } } : {}),
	});

	warnIfOutputCapped("google-api", model, result.finishReason);

	const metadata = (
		result.providerMetadata?.google as { groundingMetadata?: { webSearchQueries?: string[] } } | undefined
	)?.groundingMetadata;
	const webQueries = nonEmptyStrings(metadata?.webSearchQueries ?? []);

	const annotations = await Promise.all(
		result.sources
			.filter((source): source is typeof source & { url: string; title?: string } => source.sourceType === "url")
			.map(async (source) => ({
				type: "url_citation",
				url_citation: { url: await resolveGroundingUrl(source.url, source.title), title: source.title },
			})),
	);

	// Shaped like an OpenRouter chat completion so the OpenRouter extractor reads it.
	return {
		rawOutput: sanitizeForJson({
			model,
			choices: [{ finish_reason: result.finishReason, message: { content: result.text, annotations } }],
			groundingMetadata: metadata ?? null,
		}),
		webQueries: reportedWebQueries(webQueries, { webSearch, searchProven: annotations.length > 0 }),
		modelVersion: model,
	};
}

export const googleApi: Provider = {
	id: "google-api",
	name: "Google Gemini API",
	access: "api",
	docsAnchor: "direct-model-apis",

	isConfigured: configuredWhen("GOOGLE_GENERATIVE_AI_API_KEY"),

	async run(_model: string, prompt: string, options?: ProviderOptions): Promise<ScrapeResult> {
		return runGoogle(prompt, options?.version ?? DEFAULT_RESEARCH_MODEL, options);
	},

	async runStructuredResearch<T>({
		prompt,
		schema,
		webSearch = true,
	}: StructuredResearchOptions<T>): Promise<StructuredResearchResult<T>> {
		const object = await structuredResearch(getGoogleLanguageModel(DEFAULT_RESEARCH_MODEL), {
			prompt,
			schema,
			...(webSearch ? { tools: { google_search: google.tools.googleSearch({}) } } : {}),
		});
		return { object, modelVersion: DEFAULT_RESEARCH_MODEL };
	},
};
