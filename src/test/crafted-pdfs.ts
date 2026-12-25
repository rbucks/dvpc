import zlib from "node:zlib";

/** Small files that make a careless PDF check run for ever or fill the memory. */

type Bytes = Uint8Array<ArrayBuffer>;
const page = (parent: number) =>
  `<< /Type /Page /Parent ${parent} 0 R /MediaBox [0 0 9 9] >>`;

/** `objects[0]` is object 1, the catalog. */
function build(objects: (string | Buffer)[]): Bytes {
  const parts = objects.flatMap((body, i) => [
    Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(body as string), Buffer.from("\nendobj\n"),
  ]);
  const end = `trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n0\n%%EOF`;
  return new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.7\n"), ...parts, Buffer.from(end)]));
}
const CATALOG = "<< /Type /Catalog /Pages 2 0 R >>";

/** Each level of the page tree lists the next one twice, so the work doubles every level. */
export function doublingPageTree(levels: number, endsInAPage = false): Bytes {
  const tree = Array.from({ length: levels }, (_, i) =>
    `<< /Type /Pages /Count 1 /Kids [${3 + i} 0 R ${3 + i} 0 R] >>`);
  const last = endsInAPage ? page(1 + levels) : "<< /Type /Pages /Count 0 /Kids [] >>";
  return build([CATALOG, ...tree, last]);
}

/** A page tree that contains itself. */
export const circularPageTree = () =>
  build([CATALOG, "<< /Type /Pages /Count 1 /Kids [2 0 R] >>"]);

/** `pages` real pages in one flat list. */
export const manyPages = (pages: number) =>
  build([
    CATALOG,
    `<< /Type /Pages /Count 1 /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i} 0 R`).join(" ")}] >>`,
    ...Array.from({ length: pages }, () => page(2)),
  ]);

/** Starts like a PDF and goes on with nothing that can be read. */
export const junk = (megabytes: number): Bytes =>
  new Uint8Array(Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(megabytes * 1e6, 65)]));

/** One good page and a compressed object that unpacks to `megabytes`, 1000 times its size. */
export function compressedBomb(megabytes: number): Bytes {
  const head = Buffer.from("9 0 << /Type /Foo >>");
  const data = zlib.deflateSync(Buffer.concat([head, Buffer.alloc(megabytes * 2 ** 20, 32)]), { level: 9 });
  const dict = `<< /Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`;
  return build([
    CATALOG, "<< /Type /Pages /Count 1 /Kids [3 0 R] >>", page(2),
    Buffer.concat([Buffer.from(dict), data, Buffer.from("\nendstream")]),
  ]);
}

/** One good page and a list of tiny objects, which need far more memory than the file. */
export const tinyObjects = (count: number) =>
  build([CATALOG, "<< /Type /Pages /Count 1 /Kids [3 0 R] >>", page(2), `[${"[]".repeat(count)}]`]);

/** One compressed object that unpacks to `megabytes`, listed `copies` times under other numbers. */
export function repeatedStream(megabytes: number, copies: number): Bytes {
  const list = Buffer.from(Array.from({ length: copies }, (_, i) => `${10 + i} 0`).join(" ") + " ");
  const size = megabytes * 2 ** 20;
  const object = [Buffer.from(`<< /Length ${size} >>\nstream\n`), Buffer.alloc(size, 32), Buffer.from("\nendstream")];
  const data = zlib.deflateSync(Buffer.concat([list, ...object]), { level: 9 });
  const dict = `<< /Type /ObjStm /N ${copies} /First ${list.length} /Filter /FlateDecode /Length ${data.length} >>\nstream\n`;
  return build([
    CATALOG, "<< /Type /Pages /Count 1 /Kids [3 0 R] >>", page(2),
    Buffer.concat([Buffer.from(dict), data, Buffer.from("\nendstream")]),
  ]);
}

/** One good page and a compressed object with `count` filters, each with its own tables. */
export const filterChain = (count: number) =>
  build([
    CATALOG, "<< /Type /Pages /Count 1 /Kids [3 0 R] >>", page(2),
    `<< /Type /ObjStm /N 1 /First 4 /Filter [${"/LZWDecode ".repeat(count)}] /Length 4 >>\nstream\nabcd\nendstream`,
  ]);

/** One good page and `count` damaged objects. pdf-lib prints a warning about each. */
export const damagedObjects = (count: number) =>
  build([
    CATALOG, "<< /Type /Pages /Count 1 /Kids [3 0 R] >>", page(2), ...Array<string>(count).fill(")"),
  ]);
