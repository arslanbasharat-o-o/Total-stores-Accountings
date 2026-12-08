import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readUpload, resolveUpload, safeUploadPath, saveUpload } from "@/server/storage";

describe("standalone-safe upload storage resolution", () => {
  const createdDirs: string[] = [];
  const originalStorageDir = process.env.STORAGE_DIR;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalStorageDir === undefined) delete process.env.STORAGE_DIR;
    else process.env.STORAGE_DIR = originalStorageDir;
    for (const dir of createdDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("saves and reads uploads using app root even when cwd is .next/standalone", async () => {
    const appRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tsm-storage-"));
    createdDirs.push(appRoot);
    const standaloneCwd = path.join(appRoot, ".next", "standalone");
    fs.mkdirSync(standaloneCwd, { recursive: true });
    delete process.env.STORAGE_DIR;

    vi.spyOn(process, "cwd").mockReturnValue(standaloneCwd);

    const saved = await saveUpload(Buffer.from("proof-bytes"), "receipt.pdf", "payment-proofs");
    expect(saved.storedPath.startsWith(`storage${path.sep}uploads${path.sep}payment-proofs${path.sep}`)).toBe(true);
    expect(resolveUpload(saved.storedPath)).toBe(path.join(appRoot, saved.storedPath));
    expect((await readUpload(saved.storedPath)).toString("utf8")).toBe("proof-bytes");
    expect(safeUploadPath(path.join("..", "..", "etc", "passwd"))).toBeNull();
  });
});
