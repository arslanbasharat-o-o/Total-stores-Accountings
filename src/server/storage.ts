import { createHash, randomBytes } from "crypto";
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import path from "path";

function appRoot(): string {
  const cwd = process.cwd();
  return path.basename(cwd) === "standalone" && path.basename(path.dirname(cwd)) === ".next"
    ? path.resolve(cwd, "../..")
    : cwd;
}

function storageRoot(root = appRoot()): string {
  return path.resolve(root, process.env.STORAGE_DIR ?? "./storage/uploads");
}

function isInsideRoot(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return Boolean(relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function sanitize(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
}

export async function saveUpload(
  buffer: Buffer,
  fileName: string,
  category: string,
): Promise<{ storedPath: string; hash: string }> {
  const root = appRoot();
  const dir = path.join(/*turbopackIgnore: true*/ storageRoot(root), category);
  const hash = createHash("sha256").update(buffer).digest("hex");
  await mkdir(dir, { recursive: true });
  const storedName = `${Date.now()}-${randomBytes(4).toString("hex")}-${sanitize(fileName)}`;
  const absolute = path.join(dir, storedName);
  await writeFile(absolute, buffer);
  return { storedPath: path.relative(root, absolute), hash };
}

export async function readUpload(storedPath: string): Promise<Buffer> {
  return readFile(/*turbopackIgnore: true*/ resolveUpload(storedPath));
}

export function resolveUpload(storedPath: string): string {
  const root = appRoot();
  const uploadsRoot = storageRoot(root);
  for (const base of [root, uploadsRoot]) {
    const candidate = path.resolve(base, storedPath);
    if (isInsideRoot(uploadsRoot, candidate)) return candidate;
  }
  throw new Error("Upload path is outside the configured storage directory");
}

export function safeUploadPath(storedPath: string): string | null {
  try {
    return resolveUpload(storedPath);
  } catch {
    return null;
  }
}

/** Remove a just-uploaded file if its database import did not retain it. */
export async function deleteUpload(storedPath: string): Promise<void> {
  const absolute = resolveUpload(storedPath);
  try {
    await unlink(absolute);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

const ALLOWED_UPLOAD_EXTENSIONS = [".csv", ".xlsx", ".pdf", ".txt", ".png", ".jpg", ".jpeg"];

export function validateUpload(file: { name: string; size: number }, maxMbOverride?: number) {
  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_UPLOAD_EXTENSIONS.includes(ext)) {
    const note = ext === ".xls" ? " Legacy XLS files are not supported; save the file as XLSX or CSV." : "";
    throw new Error(`Unsupported file type "${ext || "unknown"}". Allowed: ${ALLOWED_UPLOAD_EXTENSIONS.join(", ")}.${note}`);
  }
  if (!Number.isSafeInteger(file.size) || file.size <= 0) throw new Error("File size is invalid");
  const configuredMaxMb = maxMbOverride ?? Number(process.env.MAX_UPLOAD_MB ?? 25);
  const maxMb = Number.isFinite(configuredMaxMb) && configuredMaxMb >= 1 && configuredMaxMb <= 100 ? configuredMaxMb : 25;
  if (file.size > maxMb * 1024 * 1024) throw new Error(`File exceeds the ${maxMb} MB upload limit`);
  return ext;
}
