import path from "node:path";
import { Worker } from "node:worker_threads";
import { MAX_PDF_BYTES } from "@/lib/domain/deck-size";

export { MAX_PDF_BYTES };

export type PdfValidationResult =
  | { ok: true; pageCount: number }
  | { ok: false; error: string };

/*
 * A small crafted PDF can keep pdf-lib busy for ever or fill gigabytes of memory, so pages
 * are counted on a separate thread that can be stopped. An ordinary 20 MB deck needs under
 * three seconds and half of this heap.
 */
const TIME_LIMIT_MS = 15_000;
const HEAP_LIMIT_MB = 256;
/**
 * Memory for decompressed data and copies of it, enough for about 64 MB of data. It is
 * outside the heap, so the thread counts it itself.
 */
const MAX_DECOMPRESSED_BYTES = 128 * 1024 * 1024;

/** Checks at the same time in one server process, each with its own copy of a deck. */
const MAX_RUNNING = 2;
const MAX_WAITING = 6;
const MAX_WAIT_MS = 30_000;

const WORKER_FILE = path.join(process.cwd(), "src/workers/pdf-check.cjs");

let running = 0;
const waiting: (() => void)[] = [];

/**
 * Runs `check` when fewer than MAX_RUNNING are under way. Returns null if the server is too
 * busy. Load the deck inside `check`, so that decks waiting their turn use no memory.
 */
export async function whenPdfCheckIsFree<T>(check: () => Promise<T>): Promise<T | null> {
  if (running >= MAX_RUNNING) {
    if (waiting.length >= MAX_WAITING) return null;
    const free = await new Promise<boolean>((resolve) => {
      const start = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(start), 1);
        resolve(false);
      }, MAX_WAIT_MS);
      waiting.push(start);
    });
    // Whoever finished has handed over its place, so `running` already counts this one.
    if (!free) return null;
  } else {
    running += 1;
  }
  try {
    return await check();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

/** The number of pages, or maxPages + 1 if there are more. Null: could not be counted. */
function countPages(file: Uint8Array, maxPages: number): Promise<number | null> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(WORKER_FILE, {
        workerData: { file, maxPages, maxDecompressedBytes: MAX_DECOMPRESSED_BYTES },
        resourceLimits: { maxOldGenerationSizeMb: HEAP_LIMIT_MB },
        // The thread gets none of the site's settings or secrets.
        env: {},
        execArgv: [],
      });
    } catch (error) {
      console.error("[pdf] The check could not start.", error);
      return resolve(null);
    }
    let done = false;
    const finish = (pages: number | null, problem?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (problem) console.error(`[pdf] Refused a deck: ${problem}`);
      // Wait until the thread is gone, so its memory is free before the next check starts.
      worker.terminate().finally(() => resolve(pages));
    };
    const timer = setTimeout(
      () => finish(null, `the check took over ${TIME_LIMIT_MS / 1000} seconds`),
      TIME_LIMIT_MS
    );
    worker.on("message", (pages: number | null) => finish(pages));
    worker.on("error", (error) => finish(null, `the check failed (${error.message})`));
    worker.on("exit", () => finish(null, "the check stopped early"));
  });
}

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

  const pageCount = await countPages(buffer, maxPages);
  if (pageCount === null) {
    return {
      ok: false,
      error:
        "Could not read this PDF. Make sure it is not password-protected or damaged. Exporting your slides to PDF again often fixes it.",
    };
  }

  if (pageCount < 1) {
    return { ok: false, error: "The PDF contains no slides/pages." };
  }

  if (pageCount > maxPages) {
    return {
      ok: false,
      error: `Your deck has more than ${maxPages} slides, which is the maximum. Please remove some and upload it again.`,
    };
  }

  return { ok: true, pageCount };
}
