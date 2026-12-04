import { afterEach, describe, expect, it, vi } from "vitest";
import { extractStatementWithOpenAI } from "@/server/ai/statement-extraction";
import { reviewAmbiguousReconciliationCandidates } from "@/server/ai/reconciliation-review";
import { signStatementPreview, uploadSha256, verifyStatementPreview } from "@/server/ai/statement-preview-token";
import { decryptOpenAIApiKey, encryptOpenAIApiKey } from "@/server/ai/openai-config";
import { listOpenAIStatementModels, testOpenAIStatementModel } from "@/server/ai/openai-models";
import { requestOpenAITools } from "@/server/ai/openai";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function stubResponsesApi(value: unknown) {
  const body = {
    status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] }],
  };
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("OpenAI statement reading", () => {
  it("sends PDFs through the Responses API and preserves source amounts and direction", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-openai-key");
    vi.stubEnv("SESSION_SECRET", "test-session-secret-with-at-least-32-characters");
    const fetchMock = stubResponsesApi({
      openingBalance: "$1,000.00",
      closingBalance: "$900.00",
      rows: [{
        date: "12/01/2026", postingDate: "12/02/2026", description: "ONLINE TRANSFER",
        debit: "", credit: "", amount: "$100.00", balance: "$900.00", direction: "DEBIT",
        checkNumber: "", reference: "TX-1", type: "TRANSFER",
      }],
    });

    const table = await extractStatementWithOpenAI(Buffer.from("sample pdf bytes"), "scan.pdf");

    expect(table.rows).toEqual([["12/01/2026", "12/02/2026", "ONLINE TRANSFER", "", "", "$100.00", "$900.00", "", "TX-1", "DEBIT", "TRANSFER"]]);
    expect(table.openingBalanceCents).toBe(100_000);
    expect(table.closingBalanceCents).toBe(90_000);
    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(request.store).toBe(false);
    expect(request.text.format.type).toBe("json_schema");
    const file = request.input[0].content.find((part: { type: string }) => part.type === "input_file");
    expect(file.detail).toBe("high");
    expect(file.file_data).toContain("data:application/pdf;base64,");
  });
});

describe("OpenAI review and statement preview tokens", () => {
  it("keeps only high-confidence match suggestions that reference supplied candidates", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-openai-key");
    stubResponsesApi({ reviews: [
      { paymentId: "p1", bestTransactionId: "t1", confidence: 88, reason: "Payee and date line up." },
      { paymentId: "p2", bestTransactionId: "made-up", confidence: 99, reason: "Not a supplied candidate." },
      { paymentId: "p1", bestTransactionId: "t2", confidence: 60, reason: "Low confidence." },
    ] });

    const result = await reviewAmbiguousReconciliationCandidates([{
      paymentId: "p1",
      payment: { paymentDate: "2026-12-01", amountCents: 10000, method: "ACH", payee: "North Store Utilities", references: [], checkNumber: null },
      candidates: [
        { transactionId: "t1", transactionDate: "2026-12-02", postingDate: null, debitCents: 10000, remainingCents: 10000, description: "NORTH UTIL", reference: null, checkNumber: null },
        { transactionId: "t2", transactionDate: "2026-12-02", postingDate: null, debitCents: 10000, remainingCents: 10000, description: "OTHER MERCHANT", reference: null, checkNumber: null },
      ],
    }]);

    expect(result.size).toBe(1);
    expect(result.get("p1|t1")?.reason).toBe("Payee and date line up.");
    expect(result.has("p2|made-up")).toBe(false);
    expect(result.has("p1|t2")).toBe(false);
  });

  it("signs AI preview data and rejects changes to the file or user", () => {
    vi.stubEnv("SESSION_SECRET", "test-session-secret-with-at-least-32-characters");
    const buffer = Buffer.from("statement bytes");
    const fileHash = uploadSha256(buffer);
    const table = { headers: ["Date", "Description"], rows: [["12/01/2026", "Utility payment"]] };
    const token = signStatementPreview({ userId: "user-1", bankAccountId: "account-1", fileHash, table });

    expect(verifyStatementPreview({ token, userId: "user-1", bankAccountId: "account-1", fileHash })).toEqual(table);
    expect(() => verifyStatementPreview({ token, userId: "user-2", bankAccountId: "account-1", fileHash })).toThrow(/expired|invalid/i);
    expect(() => verifyStatementPreview({ token, userId: "user-1", bankAccountId: "account-1", fileHash: "changed" })).toThrow(/expired|invalid/i);
  });
});

describe("OpenAI key encryption", () => {
  it("stores keys as authenticated ciphertext and rejects tampering", () => {
    const key = "sk-proj-private-test-key-value";
    const encryptionSecret = "a4".repeat(32);
    const encrypted = encryptOpenAIApiKey(key, encryptionSecret);

    expect(JSON.stringify(encrypted)).not.toContain(key);
    expect(decryptOpenAIApiKey(encrypted, encryptionSecret)).toBe(key);
    expect(() => decryptOpenAIApiKey({ ...encrypted, ciphertext: "00".repeat(20) }, encryptionSecret)).toThrow(/cannot be read/i);
  });
});

describe("OpenAI model setup", () => {
  it("lists statement-capable models without exposing provider errors", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      data: [
        { id: "gpt-6.2-sol" },
        { id: "gpt-4.1-mini" },
        { id: "text-embedding-3-small" },
        { id: "gpt-audio-preview" },
      ],
      has_more: false,
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(listOpenAIStatementModels("secret-test-key")).resolves.toEqual(["gpt-4.1-mini", "gpt-6.2-sol"]);
    expect(fetchMock.mock.calls[0][1]?.headers).toEqual({ Authorization: "Bearer secret-test-key" });

    vi.stubGlobal("fetch", vi.fn(async () => new Response("sensitive provider body", { status: 401 })));
    await expect(listOpenAIStatementModels("bad-test-key")).rejects.toThrow("OpenAI rejected this API key");
    await expect(listOpenAIStatementModels("bad-test-key")).rejects.not.toThrow("sensitive provider body");
  });

  it("tests the chosen model with a generated PDF and non-stored request", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify({ readable: true }) }] }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(testOpenAIStatementModel("secret-test-key", "gpt-6.2-sol")).resolves.toBeUndefined();

    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(request).toMatchObject({ model: "gpt-6.2-sol", store: false, text: { format: { type: "json_schema" } } });
    const file = request.input[0].content.find((part: { type: string }) => part.type === "input_file");
    expect(file.file_data).toMatch(/^data:application\/pdf;base64,/);
  });
});

describe("OpenAI tool calling", () => {
  it("sends function tools and returns every call in the response", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-openai-key");
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      status: "completed",
      output: [
        { type: "function_call", call_id: "call-1", name: "get_help", arguments: "{}" },
        { type: "message", content: [{ type: "output_text", text: "Checking that." }] },
        { type: "function_call", call_id: "call-2", name: "list_stores", arguments: "{}" },
      ],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestOpenAITools({
      instructions: "Help the user.",
      input: [{ role: "user", content: [{ type: "input_text", text: "Where are my stores?" }] }],
      tools: [{
        type: "function",
        name: "list_stores",
        description: "List stores.",
        parameters: { type: "object", properties: {}, additionalProperties: false },
      }],
    });

    expect(result.text).toBe("Checking that.");
    expect(result.calls).toEqual([
      { callId: "call-1", name: "get_help", arguments: "{}" },
      { callId: "call-2", name: "list_stores", arguments: "{}" },
    ]);
    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(request.tool_choice).toBe("auto");
    expect(request.tools[0]).toMatchObject({ type: "function", name: "list_stores" });
    expect(request.input[0]).toEqual({ role: "user", content: [{ type: "input_text", text: "Where are my stores?" }] });
  });
});
