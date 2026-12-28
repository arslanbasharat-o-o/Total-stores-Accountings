import { ApiError } from "@/lib/errors";
import type { AuthUser } from "@/lib/auth/access";
import { assertCompanyAccess } from "@/server/access";
import { allowAssistantRequest, buildPendingAction } from "@/server/ai/assistant";
import { summarizeAction, toolsForUser, type AssistantTool } from "@/server/ai/assistant-tools";

type Schema = {
  type?: string;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: Schema;
};

function invalid(path: string): never {
  throw new ApiError(400, `Invalid tool argument: ${path}`, "invalid_tool_arguments");
}

function validate(value: unknown, schema: Schema, path: string): void {
  if (schema.enum && !schema.enum.includes(value)) invalid(path);
  switch (schema.type) {
    case "string":
      if (typeof value !== "string" || value.length > 16_000) invalid(path);
      break;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) invalid(path);
      break;
    case "integer":
      if (!Number.isSafeInteger(value)) invalid(path);
      break;
    case "boolean":
      if (typeof value !== "boolean") invalid(path);
      break;
    case "array":
      if (!Array.isArray(value) || value.length > 100) invalid(path);
      if (schema.items) value.forEach((item, index) => validate(item, schema.items!, `${path}[${index}]`));
      break;
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) invalid(path);
      const object = value as Record<string, unknown>;
      for (const key of schema.required ?? []) {
        if (!Object.hasOwn(object, key)) invalid(`${path}.${key}`);
      }
      for (const [key, item] of Object.entries(object)) {
        const child = schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
        if (!child && schema.additionalProperties === false) invalid(`${path}.${key}`);
        if (child) validate(item, child, `${path}.${key}`);
      }
      break;
    }
    default:
      throw new ApiError(503, "This tool has an unsupported argument schema.", "unsupported_tool_schema");
  }
}

function availableTools(user: AuthUser, companyId: string): AssistantTool[] {
  if (!companyId || companyId.length > 100) throw new ApiError(400, "A workspace ID is required.", "invalid");
  assertCompanyAccess(user, companyId);
  return toolsForUser(user);
}

export function describeWhatsAppTools(user: AuthUser, companyId: string) {
  allowAssistantRequest(`whatsapp-tools:${user.id}`, 60);
  return {
    schemaVersion: "1.0",
    companyId,
    invokePath: "/api/integrations/whatsapp/tools",
    confirmPath: "/api/integrations/whatsapp/confirm",
    tools: availableTools(user, companyId).map(({ name, description, mutates, parameters }) => ({
      name, description, mutates, parameters, requiresConfirmation: mutates,
    })),
  };
}

export async function invokeWhatsAppTool(
  user: AuthUser, companyId: string, name: unknown, args: unknown,
) {
  allowAssistantRequest(`whatsapp-tools:${user.id}`, 60);
  const tool = availableTools(user, companyId).find((entry) => entry.name === name);
  if (!tool) throw new ApiError(403, "This tool is not available to you.", "tool_forbidden");
  validate(args, tool.parameters as Schema, "arguments");
  const argumentsObject = args as Record<string, unknown>;
  if (tool.mutates) {
    // Validate the summary before issuing a token. Execution still validates the
    // arguments and current permissions through the existing assistant service.
    summarizeAction(tool, argumentsObject);
    return {
      tool: tool.name,
      arguments: argumentsObject,
      pendingAction: buildPendingAction(user, companyId, [{ tool, args: argumentsObject }]),
    };
  }
  return { tool: tool.name, result: await tool.run({ user, companyId }, argumentsObject) };
}
