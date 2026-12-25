import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  circularPageTree, compressedBomb, damagedObjects, doublingPageTree, filterChain, junk, manyPages, repeatedStream, tinyObjects,
} from "@/test/crafted-pdfs";
import { validatePdfDeck, whenPdfCheckIsFree } from "../pdf";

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
      expect(res.error).toContain("more than 15 slides");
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

describe("a file made to freeze or crash the server", () => {
  const MB = 1024 * 1024;
  const start = { gap: 0, last: 0, rss: 0, peak: 0 };
  let timer: NodeJS.Timeout;
  let problems: string[];
  beforeEach(() => {
    problems = [];
    vi.spyOn(console, "error").mockImplementation((line) => void problems.push(String(line)));
    const rss = process.memoryUsage().rss;
    Object.assign(start, { gap: 0, last: Date.now(), rss, peak: rss });
    timer = setInterval(() => {
      start.gap = Math.max(start.gap, Date.now() - start.last);
      start.last = Date.now();
      start.peak = Math.max(start.peak, process.memoryUsage().rss);
    }, 20);
  });
  afterEach(() => {
    clearInterval(timer);
    vi.restoreAllMocks();
  });

  // The last value is what the server logs. Empty: the check itself said no, in good time.
  const files: [string, () => Uint8Array, RegExp][] = [
    ["a page tree that doubles 50 times", () => doublingPageTree(50), /^$/],
    ["a page tree that doubles 40 times and ends in a page", () => doublingPageTree(40, true), /^$/],
    ["a page tree that contains itself", circularPageTree, /^$/],
    ["1.5 MB that unpack to 1.5 GB", () => compressedBomb(1500), /^$/],
    ["21 KB that list one 20 MB object 100 times", () => repeatedStream(20, 100), /^$/],
    ["1 MB that lists 100,000 filters", () => filterChain(100_000), /^$/],
    ["8 MB of tiny objects", () => tinyObjects(4_000_000), /memory/i],
    ["6 MB of junk", () => junk(6), /over 15 seconds/],
  ];
  it.each(files)("%s: is refused, and the server keeps answering", async (_name, make, logged) => {
    const file = make();
    start.last = Date.now();
    start.gap = 0;
    start.rss = start.peak = process.memoryUsage().rss;
    const res = await validatePdfDeck(file, 15);
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining("Could not read this PDF") });
    // The main thread was never held up, and the whole process stayed within the limits.
    expect(start.gap).toBeLessThan(1000);
    expect((start.peak - start.rss) / MB).toBeLessThan(700);
    expect(problems.join()).toMatch(logged);
  }, 30_000);

  it("prints nothing about the damaged objects in a file", async () => {
    const out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    await validatePdfDeck(damagedObjects(50), 15);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect([...out.mock.calls, ...err.mock.calls].join()).not.toMatch(/invalid|Trying to parse/i);
  });

  it("stops counting pages just past the limit", async () => {
    const res = await validatePdfDeck(manyPages(5000), 15);
    expect(res).toEqual({ ok: false, error: expect.stringContaining("more than 15 slides") });
  });

  it("accepts an ordinary 20 MB deck", async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 10; i++) doc.addPage();
    for (let i = 0; i < 18; i++) doc.context.register(doc.context.stream(new Uint8Array(MB).fill(i)));
    for (let i = 0; i < 15_000; i++) {
      doc.context.register(doc.context.obj({ Type: "Annot", Rect: [1, 2, 3, i], Contents: `Note ${i}` }));
    }
    const file = await doc.save();
    expect(file.byteLength / MB).toBeGreaterThan(18);
    expect(await validatePdfDeck(file, 15)).toEqual({ ok: true, pageCount: 10 });
  });
});

describe("whenPdfCheckIsFree", () => {
  it("runs two checks at a time, lets six wait and refuses the rest", async () => {
    let now = 0;
    let most = 0;
    const finish: (() => void)[] = [];
    const check = async () => {
      most = Math.max(most, ++now);
      await new Promise<void>((resolve) => finish.push(resolve));
      now -= 1;
      return "done";
    };
    const all = Array.from({ length: 9 }, (_, i) => whenPdfCheckIsFree(`account ${i}`, check));
    expect(await all[8]).toBe("busy");
    while (finish.length > 0) {
      finish.shift()!();
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(await Promise.all(all)).toEqual([...Array(8).fill({ value: "done" }), "busy"]);
    expect(most).toBe(2);
    // A check that throws gives its place back.
    await expect(whenPdfCheckIsFree("account 0", async () => { throw new Error("no"); })).rejects.toThrow("no");
    expect(await whenPdfCheckIsFree("account 0", async () => "free")).toEqual({ value: "free" });
  });

  it("gives up after waiting 30 seconds", async () => {
    vi.useFakeTimers();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const running = [whenPdfCheckIsFree("a", () => held), whenPdfCheckIsFree("b", () => held)];
    const late = whenPdfCheckIsFree("late", async () => "ran");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await late).toBe("busy");
    release();
    await Promise.all(running);
    vi.useRealTimers();
    expect(await whenPdfCheckIsFree("late", async () => "free")).toEqual({ value: "free" });
  });

  it("never runs two checks of one account at once, and goes on after one that fails", async () => {
    let now = 0;
    const check = async () => {
      expect(++now).toBe(1);
      await new Promise((resolve) => setImmediate(resolve));
      now -= 1;
      throw new Error("no");
    };
    const both = await Promise.allSettled([whenPdfCheckIsFree("a", check), whenPdfCheckIsFree("a", check)]);
    expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(await whenPdfCheckIsFree("a", async () => "free")).toEqual({ value: "free" });
  });

  it("keeps the account taken while the request that waited has its turn", async () => {
    const release: (() => void)[] = [];
    const check = () => whenPdfCheckIsFree("a", () => new Promise<void>((resolve) => release.push(resolve)));
    const turn = () => new Promise((resolve) => setImmediate(resolve));
    const all = [check(), check()];
    release[0]();
    await turn();
    expect(release).toHaveLength(2);
    all.push(check());
    await turn();
    expect(release).toHaveLength(2);
    release[1]();
    await turn();
    release[2]();
    expect(await Promise.all(all)).toEqual(Array(3).fill({ value: undefined }));
  });

  it("stops waiting for the account's own check after a minute", async () => {
    vi.useFakeTimers();
    let release = () => {};
    const first = whenPdfCheckIsFree("a", () => new Promise<void>((resolve) => (release = resolve)));
    let answer: unknown = "waiting";
    const second = whenPdfCheckIsFree("a", async () => "ran").then((r) => (answer = r));
    await vi.advanceTimersByTimeAsync(59_000);
    expect(answer).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await second).toBe("own check running");
    release();
    await first;
    vi.useRealTimers();
    expect(await whenPdfCheckIsFree("a", async () => "free")).toEqual({ value: "free" });
  });

  it("gives each account one check at a time, running or waiting", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const ran: string[] = [];
    const check = (name: string) => whenPdfCheckIsFree(name, async () => {
      await held;
      ran.push(name);
    });
    const first = ["a", "b", "waits"].map(check);
    const second = ["a", "b", "waits"].map(check);
    // Only one more request waits for each account: the newest one.
    const third = ["a", "b", "waits"].map(check);
    expect(await Promise.all(second)).toEqual(Array(3).fill("own check running"));
    expect(ran).toEqual([]);
    release();
    expect(await Promise.all([...first, ...third])).toEqual(Array(6).fill({ value: undefined }));
    expect(ran.sort()).toEqual(["a", "a", "b", "b", "waits", "waits"]);
    expect(await check("waits")).toEqual({ value: undefined });
  });
});
