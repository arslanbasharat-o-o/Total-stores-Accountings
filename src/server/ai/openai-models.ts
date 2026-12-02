import { PDFDocument, StandardFonts } from "pdf-lib";
import { ApiError } from "@/lib/errors";

const MODELS_URL = "https://api.openai.com/v1/models";
const RESPONSES_URL = "https://api.openai.com/v1/responses";
const REQUEST_TIMEOUT_MS = 12_000;
const MODEL_TEST_TIMEOUT_MS = 45_000;

interface ModelListResponse {
  data?: { id?: unknown }[];
  has_more?: boolean;
  last_id?: string | null;
}

interface ResponseResult {
  status?: string;
  output?: { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[];
}

function canReadStatements(modelId: string) {
  const id = modelId.toLowerCase();
  const languageModel = /^(?:gpt-|o[1-9](?:-|$)|chatgpt-)/i.test(modelId);
  const specialized = /(?:embedding|moderation|whisper|transcri|tts|audio|realtime|image|dall-e|sora|computer-use|codex|search|instruct)/i.test(id);
  return languageModel && !specialized;
}

function responseError(status: number): ApiError {
  if (status === 401) return new ApiError(400, "OpenAI rejected this API key. Check the key and try again.", "openai_invalid_api_key");
  if (status === 403) return new ApiError(403, "This OpenAI key does not have permission for that request.", "openai_permission_denied");
  if (status === 429) return new ApiError(429, "OpenAI is rate-limiting the request. Wait a moment and try again.", "openai_rate_limited");
  if (status === 404) return new ApiError(400, "That model is not available to this OpenAI key.", "openai_model_unavailable");
  if (status === 400) return new ApiError(400, "That model cannot handle this app’s statement format. Choose another model.", "openai_model_unsupported");
  return new ApiError(502, "OpenAI could not complete the check. Try again shortly.", "openai_check_failed");
}

async function fetchOpenAI(url: string, init: RequestInit, timeout = REQUEST_TIMEOUT_MS): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw new ApiError(502, timedOut ? "OpenAI took too long to respond. Try again." : "OpenAI could not be reached. Check the connection and try again.", "openai_unavailable");
  }
}

export async function listOpenAIStatementModels(apiKey: string): Promise<string[]> {
  const models = new Set<string>();
  let after: string | undefined;

  for (let page = 0; page < 5; page += 1) {
    const url = new URL(MODELS_URL);
    url.searchParams.set("limit", "100");
    if (after) url.searchParams.set("after", after);
    const response = await fetchOpenAI(url.toString(), {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok) throw responseError(response.status);

    const payload = await response.json().catch(() => null) as ModelListResponse | null;
    if (!payload || !Array.isArray(payload.data)) {
      throw new ApiError(502, "OpenAI returned an unreadable model list. Try again.", "openai_model_list_invalid");
    }
    for (const item of payload.data) {
      if (typeof item.id === "string" && canReadStatements(item.id)) models.add(item.id);
    }
    if (!payload.has_more || !payload.last_id) break;
    after = payload.last_id;
  }

  const result = [...models].sort((a, b) => a.localeCompare(b));
  if (result.length === 0) {
    throw new ApiError(400, "This key has no available models for statement reading and matching.", "openai_no_supported_models");
  }
  return result;
}

export function recommendedOpenAIModel(models: string[]): string {
  const preferred = process.env.OPENAI_MODEL?.trim() || "gpt-6.2-sol";
  if (models.includes(preferred)) return preferred;
  for (const model of ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6-luna", "gpt-4.1", "gpt-4.1-mini", "gpt-4o-mini"]) {
    if (models.includes(model)) return model;
  }
  return models[0];
}

export async function testOpenAIStatementModel(apiKey: string, model: string): Promise<void> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([300, 120]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText("Statement model check: TXSTORE 4831", { x: 18, y: 68, size: 14, font });
  const fileData = `data:application/pdf;base64,${Buffer.from(await pdf.save()).toString("base64")}`;

  const response = await fetchOpenAI(RESPONSES_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      store: false,
      max_output_tokens: 40,
      instructions: "Read the supplied sample PDF. Return readable=true only if it contains the exact code TXSTORE 4831.",
      input: [{
        role: "user",
        content: [
          { type: "input_text", text: "Check that you can read this PDF." },
          { type: "input_file", filename: "statement-model-check.pdf", file_data: fileData },
        ],
      }],
      text: {
        format: {
          type: "json_schema",
          name: "statement_model_check",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["readable"],
            properties: { readable: { type: "boolean" } },
          },
        },
      },
    }),
  }, MODEL_TEST_TIMEOUT_MS);
  if (!response.ok) throw responseError(response.status);

  const result = await response.json().catch(() => null) as ResponseResult | null;
  const output = result?.output?.flatMap((item) => item.type === "message" ? item.content ?? [] : [])
    .find((part) => part.type === "output_text")?.text;
  if (!output || result?.status === "incomplete") {
    throw new ApiError(400, "This model could not read the sample PDF. Choose another model.", "openai_model_test_incomplete");
  }
  try {
    const parsed = JSON.parse(output) as { readable?: unknown };
    if (parsed.readable !== true) throw new Error("Sample was not read");
  } catch {
    throw new ApiError(400, "This model could not read the sample PDF. Choose another model.", "openai_model_test_failed");
  }
}
