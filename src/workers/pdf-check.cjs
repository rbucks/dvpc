/* eslint-disable @typescript-eslint/no-require-imports -- plain JavaScript, see below */

/*
 * Counts the pages of one PDF on its own thread. Only pdf-check.ts starts this file.
 *
 * It is plain JavaScript, loaded by path, so the build does not bundle it. next.config.ts
 * lists it and the pdf-lib file below, which has no other dependencies, for deployment.
 */
const { parentPort, workerData } = require("node:worker_threads");
const { file, maxPages, maxByteArrays } = workerData;

/**
 * Byte arrays live outside the JavaScript heap, so the thread's heap limit does not cover
 * them. A small file can make pdf-lib create gigabytes of them: by unpacking data, by
 * copying one object thousands of times, or with a long list of filters. So every one it
 * creates is counted here, before it is made. This must come before pdf-lib is loaded.
 */
let created = 0;
function count(bytes) {
  created += bytes;
  if (created > maxByteArrays) throw new Error("too much data");
}
for (const name of ["Uint8Array", "Uint8ClampedArray", "Uint16Array"]) {
  const Original = globalThis[name];
  // slice() and similar methods make their copies with this constructor too.
  globalThis[name] = class extends Original {
    constructor(...args) {
      if (typeof args[0] === "number") count(args[0] * Original.BYTES_PER_ELEMENT);
      super(...args);
    }
  };
}
// pdf-lib prints a line for every damaged object, and the server would have to print them.
console.log = console.warn = console.error = () => {};

const { PDFDocument, PDFPageLeaf, PDFPageTree } = require("pdf-lib/dist/pdf-lib.min.js");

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
    const doc = await PDFDocument.load(new Uint8Array(file.buffer, file.byteOffset, file.byteLength), {
      ignoreEncryption: false,
      updateMetadata: false,
      parseSpeed: Infinity,
    });
    const pageCount = countPages(doc);
    // pdf-lib skips an object it could not read, so ask here as well.
    return created > maxByteArrays ? null : pageCount;
  } catch {
    return null;
  }
}

check().then((pageCount) => parentPort.postMessage(pageCount));
