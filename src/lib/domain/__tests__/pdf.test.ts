import { describe, it, expect } from "vitest";
import { PDFDocument } from "pdf-lib";
import { validatePdfDeck } from "../pdf";

async function makePdf(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    doc.addPage([640, 360]);
  }
  return Buffer.from(await doc.save());
}

describe("validatePdfDeck", () => {
  it("accepts a valid 10-slide PDF within the 15-slide limit", async () => {
    const buf = await makePdf(10);
    const res = await validatePdfDeck(buf, 15);
    expect(res).toEqual({ ok: true, pageCount: 10 });
  });

  it("accepts an exact 15-slide PDF", async () => {
    const buf = await makePdf(15);
    const res = await validatePdfDeck(buf, 15);
    expect(res).toEqual({ ok: true, pageCount: 15 });
  });

  it("rejects a 16-slide PDF with a clear message", async () => {
    const buf = await makePdf(16);
    const res = await validatePdfDeck(buf, 15);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.pageCount).toBe(16);
      expect(res.error).toContain("15-slide maximum");
    }
  });

  it("rejects non-PDF bytes", async () => {
    const res = await validatePdfDeck(Buffer.from("not a pdf file"), 15);
    expect(res.ok).toBe(false);
  });

  it("rejects a file that only starts like a PDF", async () => {
    const res = await validatePdfDeck(Buffer.from("%PDF-1.7 and then nothing"), 15);
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining("Could not read this PDF") });
  });
});
