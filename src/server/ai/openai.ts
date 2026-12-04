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
    id?: string;
    call_id?: string;
    name?: string;
    arguments?: string;
    content?: { type?: string; text?: string; refusal?: string }[];
  }[];
}

export interface OpenAIFunctionTool {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export type OpenAIInputItem =
  | { role: "user"; content: { type: "input_text"; text: string }[] }
  | { role: "assistant"; content: { type: "output_text"; text: string }[] }
  | { type: "function_call"; call_id: string; name: string; arguments: string }
  | { type: "function_call_output"; call_id: string; output: string };

export interface OpenAIToolRequest {
  instructions: string;
  input: OpenAIInputItem[];
  tools: OpenAIFunctionTool[];
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export interface OpenAIToolResult {
  text: string;
  calls: { callId: string; name: string; arguments: string }[];
  refusal: boolean;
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

/**
 * Run one Responses API turn with function tools. The caller is responsible
 * for executing the returned calls and sending their outputs back.
 */
export async function requestOpenAITools(request: OpenAIToolRequest): Promise<OpenAIToolResult> {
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
        model: configuredModel,
        store: false,
        max_output_tokens: request.maxOutputTokens ?? 1_200,
        instructions: request.instructions,
        input: request.input,
        tools: request.tools,
        tool_choice: "auto",
      }),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw new ApiError(502, timedOut ? "The assistant took too long to respond. Try again." : "The assistant could not be reached. Try again.", "ai_unavailable");
  }

  if (!response.ok) {
    // Do not pass upstream response bodies into API errors or logs; they may contain user content.
    throw new ApiError(502, "The assistant could not complete this request. Try again.", "ai_unavailable");
  }

  const result = await response.json().catch(() => null) as ResponsesApiResult | null;
  if (!result || result.status === "incomplete") {
    throw new ApiError(502, "The assistant returned an incomplete result. Try again.", "ai_incomplete");
  }

  const content = result.output?.flatMap((item) => item.type === "message" ? item.content ?? [] : []) ?? [];
  const refusal = content.some((part) => part.type === "refusal");
  const text = content
    .filter((part) => part.type === "output_text")
    .map((part) => part.text ?? "")
    .join("\n")
    .trim();
  const calls = (result.output ?? [])
    .filter((item) => item.type === "function_call" && item.call_id && item.name && typeof item.arguments === "string")
    .map((item) => ({
      callId: item.call_id as string,
      name: item.name as string,
      arguments: item.arguments as string,
    }));

  if (!text && calls.length === 0 && !refusal) {
    throw new ApiError(502, "The assistant did not return a usable result. Try again.", "ai_empty_result");
  }
  return { text, calls, refusal };
}
