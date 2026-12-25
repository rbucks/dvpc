/* eslint-disable @typescript-eslint/no-require-imports -- plain JavaScript, see below */

/*
 * Counts the pages of one PDF on its own thread. Only pdf-check.ts starts this file.
 *
 * It is plain JavaScript, loaded by path, so the build does not bundle it. next.config.ts
 * lists it and the pdf-lib file below, which has no other dependencies, for deployment.
 */
const { parentPort, workerData } = require("node:worker_threads");
const {
  PDFContext,
  PDFDocument,
  PDFPageLeaf,
  PDFPageTree,
  PDFRawStream,
  decodePDFRawStream,
} = require("pdf-lib/dist/pdf-lib.min.js");

const { file, maxPages, maxDecompressedBytes } = workerData;

/**
 * Decompressed data lives outside the JavaScript heap, so the thread's heap limit does not
 * cover it. Every pdf-lib decoder gets more room through one method: count all of it there.
 * If a new pdf-lib works differently this throws, and every file is refused.
 *
 * pdf-lib also copies the data of each stream object with slice(). A compressed list can
 * name the same object thousands of times, so the copies count too.
 */
let decompressed = 0;
function count(bytes) {
  decompressed += bytes;
  if (decompressed > maxDecompressedBytes) throw new Error("too much data");
}
function limitDecompression() {
  const copy = Uint8Array.prototype.slice;
  Object.defineProperty(Uint8Array.prototype, "slice", {
    value(start, end) {
      count(this.subarray(start, end).byteLength);
      return copy.call(this, start, end);
    },
  });
  const empty = PDFRawStream.of(
    PDFContext.create().obj({ Filter: "RunLengthDecode" }),
    new Uint8Array(0)
  );
  let decoder = decodePDFRawStream(empty);
  while (!Object.hasOwn(decoder, "ensureBuffer")) decoder = Object.getPrototypeOf(decoder);
  const grow = decoder.ensureBuffer;
  decoder.ensureBuffer = function (size) {
    const now = this.buffer.byteLength;
    // A full buffer is replaced by one at least twice as large.
    if (size > now) count(Math.max(size, 2 * now));
    return grow.call(this, size);
  };
}

/** Returns the number of pages, or maxPages + 1 as soon as there are more than allowed. */
function countPages(doc) {
  const seen = new Set();
  const waiting = [doc.catalog.Pages()];
  let pages = 0;
  while (waiting.length > 0) {
    const node = waiting.pop();
    // Every node has one parent. One that turns up again would be counted without end.
    if (seen.has(node)) throw new Error("repeated page-tree node");
    seen.add(node);
    if (node instanceof PDFPageTree) {
      const kids = node.Kids();
      for (let i = 0; i < kids.size(); i++) waiting.push(doc.context.lookup(kids.get(i)));
    } else if (node instanceof PDFPageLeaf) {
      pages += 1;
      if (pages > maxPages) return pages;
    }
  }
  return pages;
}

async function check() {
  try {
    const doc = await PDFDocument.load(file, {
      ignoreEncryption: false,
      updateMetadata: false,
      parseSpeed: Infinity,
    });
    const pageCount = countPages(doc);
    // pdf-lib skips an object it could not decompress, so ask here as well.
    return decompressed > maxDecompressedBytes ? null : pageCount;
  } catch {
    return null;
  }
}

limitDecompression();
check().then((pageCount) => parentPort.postMessage(pageCount));
