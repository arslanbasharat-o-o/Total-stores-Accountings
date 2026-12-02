import { ApiError } from "@/lib/errors";
import { validateUpload } from "@/server/storage";
import type { NextRequest } from "next/server";

interface UploadedFile {
  fileName: string;
  buffer: Buffer;
}

function uploadLimitMb(override?: number): number {
  const configured = override ?? Number(process.env.MAX_UPLOAD_MB ?? 25);
  return Number.isFinite(configured) && configured >= 1 && configured <= 100 ? configured : 25;
}

/** Parse multipart form data while enforcing a byte limit even without Content-Length. */
export async function readForm(req: NextRequest, maxMb?: number): Promise<FormData> {
  const limitMb = uploadLimitMb(maxMb);
  const maxBytes = Math.ceil(limitMb * 1024 * 1024) + 1024 * 1024;
  const contentLength = req.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength) || !Number.isSafeInteger(Number(contentLength))) {
      throw new ApiError(400, "Invalid request body size", "invalid_body");
    }
    if (Number(contentLength) > maxBytes) {
      throw new ApiError(413, `Upload request exceeds the ${limitMb} MB limit`, "upload_too_large");
    }
  }
  if (!req.body) throw new ApiError(400, "A multipart form is required", "invalid_upload");

  const reader = req.body.getReader();
  let bytesRead = 0;
  let exceeded = false;
  const boundedBody = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        bytesRead += value.byteLength;
        if (bytesRead > maxBytes) {
          exceeded = true;
          await reader.cancel().catch(() => undefined);
          controller.error(new Error("Upload request too large"));
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });

  try {
    const boundedRequest = new Request(req.url, {
      method: req.method,
      headers: req.headers,
      body: boundedBody,
      duplex: "half",
    } as RequestInit);
    return await boundedRequest.formData();
  } catch {
    if (exceeded) throw new ApiError(413, `Upload request exceeds the ${limitMb} MB limit`, "upload_too_large");
    throw new ApiError(400, "Invalid multipart form", "invalid_upload");
  } finally {
    reader.releaseLock();
  }
}

/** Extract and validate a single file from an already-parsed multipart form. */
export async function fileFromForm(form: FormData, field = "file", maxMb?: number): Promise<UploadedFile> {
  const file = form.get(field);
  if (!(file instanceof File)) {
    throw new ApiError(400, `No file was provided in the "${field}" field`, "invalid_upload");
  }
  try {
    validateUpload({ name: file.name, size: file.size }, maxMb);
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "Invalid file", "invalid_upload");
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length !== file.size) {
    throw new ApiError(400, "Uploaded file size could not be verified", "invalid_upload");
  }
  return { fileName: file.name, buffer };
}

/** Read a form field as a string, or undefined when absent. */
export function formString(form: FormData, key: string): string | undefined {
  const value = form.get(key);
  if (value === null) return undefined;
  return typeof value === "string" ? value : undefined;
}

export function formNumber(form: FormData, key: string): number | undefined {
  const value = formString(form, key);
  if (value === undefined || value.trim() === "") return undefined;
  if (!/^-?\d+$/.test(value.trim())) throw new ApiError(400, `The "${key}" field must be a whole number`, "invalid_number");
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new ApiError(400, `The "${key}" field is outside the supported range`, "invalid_number");
  return n;
}

export function formJson<T>(form: FormData, key: string): T | undefined {
  const value = formString(form, key);
  if (!value) return undefined;
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new ApiError(400, `The "${key}" field contains invalid JSON`, "invalid_json");
  }
}
