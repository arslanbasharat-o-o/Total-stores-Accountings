import { ApiError } from "@/lib/errors";
import { getConfiguredOpenAIApiKey, getConfiguredOpenAIModel } from "@/server/ai/openai-config";

const RESPONSES_URL = "https://api.openai.com/v1/responses";
const REQUEST_TIMEOUT_MS = 45_000;

export type OpenAIInputContent =
  | { type: "input_text"; text: string }
  | { type: "input_file"; filename: string; file_data: string; detail?: "auto" | "low" | "high" };

interface StructuredRequest {
  model?: string;
  name: string;
  instructions: string;
  content: OpenAIInputContent[];
  schema: Record<string, unknown>;
  maxOutputTokens: number;
  timeoutMs?: number;
}

interface ResponsesApiResult {
  status?: string;
  output?: {
    type?: string;
    content?: { type?: string; text?: string; refusal?: string }[];
  }[];
}

export async function openAIIsConfigured(): Promise<boolean> {
  try {
    return Boolean(await getConfiguredOpenAIApiKey());
  } catch {
    return false;
  }
}

export async function requestOpenAIStructured<T>(request: StructuredRequest): Promise<T> {
  const apiKey = await getConfiguredOpenAIApiKey();
  if (!apiKey) throw new ApiError(503, "OpenAI is not configured on this server", "ai_not_configured");
  const configuredModel = await getConfiguredOpenAIModel();

  let response: Response;
  try {
    response = await fetch(RESPONSES_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(request.timeoutMs ?? REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        model: request.model?.trim() || configuredModel,
        store: false,
        max_output_tokens: request.maxOutputTokens,
        instructions: request.instructions,
        input: [{ role: "user", content: request.content }],
        text: {
          format: {
            type: "json_schema",
            name: request.name,
            strict: true,
            schema: request.schema,
          },
        },
      }),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw new ApiError(502, timedOut ? "OpenAI took too long to respond. Try again or review the file manually." : "OpenAI could not be reached. Try again or review the file manually.", "ai_unavailable");
  }

  if (!response.ok) {
    // Do not pass upstream response bodies into API errors or logs; they may contain user content.
    throw new ApiError(502, "OpenAI could not process this request. Try again or review the file manually.", "ai_unavailable");
  }

  const result = await response.json().catch(() => null) as ResponsesApiResult | null;
  if (!result || result.status === "incomplete") {
    throw new ApiError(502, "OpenAI returned an incomplete result. Try again or review the file manually.", "ai_incomplete");
  }

  const content = result.output?.flatMap((item) => item.type === "message" ? item.content ?? [] : []) ?? [];
  if (content.some((part) => part.type === "refusal")) {
    throw new ApiError(502, "OpenAI could not read this file. Review the columns manually or upload a clearer copy.", "ai_refusal");
  }
  const output = content.find((part) => part.type === "output_text")?.text;
  if (!output) throw new ApiError(502, "OpenAI did not return a usable result. Try again or review the file manually.", "ai_empty_result");
  try {
    return JSON.parse(output) as T;
  } catch {
    throw new ApiError(502, "OpenAI returned an unreadable result. Try again or review the file manually.", "ai_invalid_result");
  }
}
