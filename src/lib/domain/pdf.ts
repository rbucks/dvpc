import { PDFDocument } from "pdf-lib";
import { MAX_PDF_BYTES } from "@/lib/domain/deck-size";

export { MAX_PDF_BYTES };

export type PdfValidationResult =
  | { ok: true; pageCount: number }
  | { ok: false; error: string; pageCount?: number };

export async function validatePdfDeck(
  buffer: Uint8Array | Buffer,
  maxPages = 15
): Promise<PdfValidationResult> {
  if (!buffer || buffer.byteLength === 0) {
    return { ok: false, error: "The uploaded file is empty." };
  }

  if (buffer.byteLength > MAX_PDF_BYTES) {
    return {
      ok: false,
      error: "PDF file exceeds the 20 MB size limit. Please compress images and try again.",
    };
  }

  // Verify %PDF- magic header
  if (buffer.byteLength < 5) {
    return { ok: false, error: "File must be a valid PDF document." };
  }
  const header = Buffer.from(buffer.slice(0, 5)).toString("ascii");
  if (header !== "%PDF-") {
    return { ok: false, error: "File must be a valid PDF document (.pdf)." };
  }

  let pageCount: number;
  try {
    // A damaged file can load and fail only when its pages are counted.
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    pageCount = doc.getPageCount();
  } catch {
    return {
      ok: false,
      error:
        "Could not read this PDF. Make sure it is not password-protected or corrupted.",
    };
  }

  if (pageCount < 1) {
    return { ok: false, error: "The PDF contains no slides/pages." };
  }

  if (pageCount > maxPages) {
    return {
      ok: false,
      pageCount,
      error: `Your deck has ${pageCount} slides, which exceeds the ${maxPages}-slide maximum. Please remove ${pageCount - maxPages} slide${pageCount - maxPages === 1 ? "" : "s"} and re-upload.`,
    };
  }

  return { ok: true, pageCount };
}
