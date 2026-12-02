import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fileFromForm, formNumber, readForm } from "@/server/upload";

describe("upload validation", () => {
  it("rejects an oversized file before reading it into memory", async () => {
    const file = new File([], "statement.csv");
    Object.defineProperty(file, "size", { value: 1_048_577 });
    const readFile = vi.spyOn(file, "arrayBuffer");
    const form = new FormData();
    form.set("file", file);

    await expect(fileFromForm(form, "file", 1)).rejects.toMatchObject({ code: "invalid_upload" });
    expect(readFile).not.toHaveBeenCalled();
  });

  it("rejects unsupported legacy XLS files clearly", async () => {
    const form = new FormData();
    form.set("file", new File(["legacy"], "statement.xls"));
    await expect(fileFromForm(form)).rejects.toThrow(/save the file as XLSX or CSV/i);
  });

  it("parses ordinary multipart forms through the bounded request reader", async () => {
    const form = new FormData();
    form.set("companyId", "company-1");
    const request = new NextRequest("http://localhost/api/upload", { method: "POST", body: form });
    const parsed = await readForm(request, 1);
    expect(parsed.get("companyId")).toBe("company-1");
  });

  it("rejects an oversized multipart request before parsing it", async () => {
    const request = new NextRequest("http://localhost/api/upload", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=test", "content-length": "3145728" },
      body: "unused",
    });
    await expect(readForm(request, 1)).rejects.toMatchObject({ code: "upload_too_large" });
  });

  it("does not silently truncate invalid numeric form fields", () => {
    const form = new FormData();
    form.set("month", "1.5");
    expect(() => formNumber(form, "month")).toThrow(/whole number/i);
    form.set("month", "13");
    expect(formNumber(form, "month")).toBe(13);
  });
});
