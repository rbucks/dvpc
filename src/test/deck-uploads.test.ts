import fs from "fs/promises";
import path from "path";
import { NextRequest } from "next/server";
import { PDFDocument } from "pdf-lib";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH as patchApp } from "@/app/api/tenants/[tenant]/applications/[id]/route";
import * as deckRoute from "@/app/api/tenants/[tenant]/applications/[id]/deck/route";
import { POST as finishRoute } from "@/app/api/tenants/[tenant]/applications/[id]/deck/finish/route";
import { GET as download } from "@/app/api/uploads/[...key]/route";
import { whenPdfCheckIsFree } from "@/lib/domain/pdf";
import { uploadDeck as uploadInBrowser } from "@/lib/upload-deck";
import {
  deployed, expires, files, fromBrowser, linkTo, requests, resetFakeBlob, settings, startFakeBlob, stopFakeBlob, TOKEN,
} from "./fake-blob";
import { circularPageTree, compressedBomb, doublingPageTree, tinyObjects } from "./crafted-pdfs";
import {
  actAs, BASE, call, db, eq, hold, makeApp, makeCycle, makeTenant, s, testState, verifiedUser,
} from "./helpers";
import { finish, makePdf, removeIncoming, send, sendDeck, start, uploadDeck, type Kind } from "./upload-steps";

// Codes are turned off in the app. This keeps their code tested.
vi.mock("@/lib/phone-codes", () => ({ PHONE_CODES_ON: true }));

type User = Awaited<ReturnType<typeof verifiedUser>>;
type App = Awaited<ReturnType<typeof makeApp>>;
type Bytes = Uint8Array<ArrayBuffer>;
const MB = 1024 * 1024;
const CHECK = linkTo("store-check.txt");
let n = 0;
let slug: string;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let owner: User;
let other: User;
let app: App;
let p: { tenant: string; id: string };
let pdf: Bytes;
let newer: Bytes;
let logs: string[];
const made: string[] = [];

beforeAll(async () => {
  await startFakeBlob();
  pdf = await makePdf(1);
  newer = await makePdf(2);
});
afterAll(async () => {
  await stopFakeBlob();
  for (let i = 1; i <= n; i++) await fs.rm(path.resolve(".local-uploads", `send${i}`), { recursive: true, force: true });
  for (const id of made) await removeIncoming(id);
});
beforeEach(async () => {
  resetFakeBlob();
  slug = `send${++n}`;
  const tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id, { maxSlides: 5 });
  owner = await verifiedUser(`owner${n}@school.edu`);
  other = await verifiedUser(`other${n}@school.edu`);
  app = await makeApp(cycle, owner.id);
  made.push(app.id);
  p = { tenant: slug, id: app.id };
  logs = [];
  for (const m of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, m).mockImplementation((...a) => void logs.push(a.map(String).join(" ")));
  }
  deployed();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const row = async (id = app.id) => (await db.select().from(s.applications).where(eq(s.applications.id, id)))[0];
const setApp = (values: Partial<App>) => db.update(s.applications).set(values).where(eq(s.applications.id, app.id));
const setCycle = (values: Partial<typeof cycle>) => db.update(s.cycles).set(values).where(eq(s.cycles.id, cycle.id));
const permissions = () => db.select().from(s.deckUploads).where(eq(s.deckUploads.applicationId, app.id));
/** Decks in the store, without the file that shows what kind of store it is. */
const stored = () => [...files.keys()].filter((link) => link !== CHECK);
const linkOf = (url: string) => linkTo(url.replace("/api/uploads/", ""));
const incoming = () => stored().filter((link) => link.includes("/incoming/"));
async function open(user: User | null, url: string) {
  actAs(user);
  const key = url.replace(/^\/api\/uploads\//, "").split("/");
  return download(new NextRequest(new URL(url, BASE)), { params: Promise.resolve({ key }) });
}
const opened = async (url: string) => Buffer.from(await (await open(owner, url)).arrayBuffer());
const isDeck = async (url: string, file: Bytes) => expect((await opened(url)).equals(Buffer.from(file))).toBe(true);
/** An entry that already has a deck, to show that a failed upload leaves it alone. */
async function withDeck(kind: Kind = "initial") {
  if (kind === "final") await setApp({ status: "finalist", submittedAt: new Date() });
  const res = await uploadDeck(owner, p, kind, pdf);
  expect(res.status, res.text).toBe(200);
  return { url: res.json.url as string, before: await row() };
}
/** A PDF of exactly this many bytes. */
async function pdfOf(size: number): Promise<Bytes> {
  const build = async (padding: number) => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.context.register(doc.context.stream(new Uint8Array(padding).fill(120)));
    return new Uint8Array(await doc.save({ useObjectStreams: false }));
  };
  const first = await build(size - 5000);
  const exact = await build(size - 5000 + (size - first.length));
  expect(exact.length).toBe(size);
  return exact;
}

describe("a deck of up to 20 MB", () => {
  it.each(["initial", "final"] as const)("goes straight to the private store as an %s deck and can be opened", async (kind) => {
    if (kind === "final") await setApp({ status: "finalist", submittedAt: new Date() });
    const large = await pdfOf(20 * MB);
    const started = await start(owner, p, kind, "My deck (1).pdf");
    expect(started.status).toBe(200);
    expect(new URL(started.json.uploadUrl).origin).toBe("https://vercel.com");
    expect((await send(owner, p, started.json.uploadUrl, large)).status).toBe(200);
    expect((await row())[`${kind}DeckUrl`]).toBeNull();
    const res = await finish(owner, p, started.json.uploadId);
    expect(res.status, res.text).toBe(200);
    expect(res.json).toMatchObject({ ok: true, filename: "My_deck__1_.pdf", slideCount: 1, maxSlides: 5 });
    const after = await row();
    expect([after[`${kind}DeckUrl`], after[`${kind}DeckFilename`], after[`${kind}DeckSlideCount`]]).toEqual([
      res.json.url, "My_deck__1_.pdf", 1,
    ]);
    await isDeck(res.json.url, large);
    // Only the checked copy is left, and the store will not delete that one by itself.
    expect(stored()).toEqual([linkOf(res.json.url)]);
    expect(expires.has(linkOf(res.json.url))).toBe(false);
    expect(await permissions()).toEqual([]);
  });

  it("is refused by the store when it is one byte larger", async () => {
    const { url, before } = await withDeck();
    const { json } = await start(owner, p, "initial");
    const sent = await send(owner, p, json.uploadUrl, await pdfOf(20 * MB + 1));
    expect([sent.status, sent.text]).toEqual([400, expect.stringContaining("cannot be greater than 20971520")]);
    expect((await finish(owner, p, json.uploadId)).status).toBe(409);
    expect(await row()).toEqual(before);
    await isDeck(url, pdf);
  });

  it("is refused by the app too if the store lets a larger one through", async () => {
    const { before } = await withDeck();
    const uploadId = await sendDeck(owner, p, "initial", newer);
    files.set(incoming()[0], Buffer.from(await pdfOf(20 * MB + 1)));
    const res = await finish(owner, p, uploadId);
    expect([res.status, res.json.error]).toEqual([400, expect.stringContaining("20 MB")]);
    expect(await row()).toEqual(before);
    expect(incoming()).toEqual([]);
  });

  it("is never read past the limit, whatever the stored file does", async () => {
    const uploadId = await sendDeck(owner, p, "initial", newer);
    settings.endless = true;
    expect((await finish(owner, p, uploadId)).status).toBe(400);
    // What was sent includes what was still in the connection's buffers.
    expect(settings.sent).toBeLessThan(30 * MB);
    expect((await row()).initialDeckUrl).toBeNull();
  });

  it("is sent on as it arrives when opened, not collected first", async () => {
    const { url } = await withDeck();
    let release!: () => void;
    settings.secondHalf = new Promise((r) => (release = r));
    const reader = (await open(owner, url)).body!.getReader();
    const first = await reader.read();
    expect(first.value!.length).toBeLessThan(pdf.length);
    release();
    let size = first.value!.length;
    for (let r = await reader.read(); !r.done; r = await reader.read()) size += r.value.length;
    expect(size).toBe(pdf.length);
  });
});

describe("the upload link", () => {
  it("allows one new PDF at one path, for a few minutes, and nothing else", async () => {
    const { json } = await start(owner, p, "initial");
    const link = json.uploadUrl as string;
    const q = new URL(link).searchParams;
    expect(q.get("pathname")).toBe(`incoming/${app.id}-initial-${json.uploadId}.pdf`);
    expect(Object.fromEntries([...q].filter(([k]) => !/delegation|signature|pathname/.test(k)))).toEqual({
      "vercel-blob-allowed-content-types": "application/pdf",
      "vercel-blob-maximum-size-in-bytes": String(20 * MB),
      "vercel-blob-add-random-suffix": "false",
      "vercel-blob-allow-overwrite": "false",
      "vercel-blob-ttl-days": "1",
    });
    const scope = JSON.parse(Buffer.from(q.get("vercel-blob-delegation")!.split(".")[0], "base64url").toString());
    expect(scope).toMatchObject({ operations: ["put"], pathname: q.get("pathname"), maximumSizeInBytes: 20 * MB });
    expect(scope.validUntil - Date.now()).toBeLessThanOrEqual(15 * 60_000);

    const changed = (key: string, value: string) => {
      const u = new URL(link);
      u.searchParams.set(key, value);
      return u.href;
    };
    const tries: [string, string][] = [
      ["PUT", changed("pathname", "incoming/other.pdf")],
      ["PUT", changed("pathname", `${slug}/x.html`)],
      ["PUT", changed("vercel-blob-maximum-size-in-bytes", String(900 * MB))],
      ["PUT", changed("vercel-blob-allow-overwrite", "true")],
      ["PUT", changed("vercel-blob-ttl-days", "700")],
      ["PUT", changed("vercel-blob-valid-until", String(Date.now() + 1e10))],
      ["PUT", changed("vercel-blob-allowed-content-types", "text/html")],
      ["GET", link],
      ["DELETE", link],
    ];
    for (const [method, url] of tries) {
      const res = await fromBrowser(url, { method, body: method === "PUT" ? pdf : undefined });
      expect([method, url, res.status]).toEqual([method, url, 403]);
    }
    expect(stored()).toEqual([]);
    expect((await send(owner, p, link, pdf)).status).toBe(200);
    expect((await send(owner, p, link, newer)).status).toBe(400);
    // The store's own address, which the browser is told, opens nothing alone.
    expect((await fromBrowser(incoming()[0], { method: "GET" })).status).toBe(403);
    expect((await open(owner, `/api/uploads/${q.get("pathname")}`)).status).toBe(404);
  });

  it("stops working after 15 minutes, and so does the permission to attach", async () => {
    const { before } = await withDeck();
    const late = await start(owner, p, "initial");
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 16 * 60_000 });
    expect((await send(owner, p, late.json.uploadUrl, newer)).status).toBe(403);
    vi.useRealTimers();
    const uploadId = await sendDeck(owner, p, "initial", newer);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 16 * 60_000 });
    expect((await finish(owner, p, uploadId)).status).toBe(409);
    expect(await row()).toEqual(before);
  });

  it("is not shown, logged or saved anywhere, and holds no store token", async () => {
    const { json, text } = await start(owner, p, "initial");
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain("clientSigningToken");
    const done = await uploadDeck(owner, p, "initial", newer);
    settings.mode = "down";
    await start(owner, p, "initial");
    const saved = JSON.stringify([await row(), await permissions()]);
    for (const place of [done.text, saved, logs.join("\n"), JSON.stringify(testState.outbox)]) {
      expect(place).not.toMatch(/vercel-storage\.com|vercel_blob|vercel-blob-|SuperSecret/);
      expect(place).not.toContain(json.uploadUrl);
    }
  });

  const refusals: [string, Kind, number, () => Promise<unknown>][] = [
    ["a passed deadline", "initial", 403, () => setCycle({ deadlineAt: new Date(Date.now() - 1000) })],
    ["a closed phase", "initial", 403, () => setCycle({ phase: "screening" })],
    ["an entry that is not a finalist", "final", 403, async () => {}],
    ["a final that has begun", "final", 403, async () => {
      await setApp({ status: "finalist", submittedAt: new Date() });
      await setCycle({ phase: "final" });
    }],
    ["an unverified phone", "initial", 403, async () => {
      await db.update(s.tenants).set({ requirePhoneVerification: true }).where(eq(s.tenants.slug, slug));
      await db.update(s.user).set({ phoneNumberVerified: false }).where(eq(s.user.id, owner.id));
    }],
  ];
  it.each(refusals)("is not given for %s", async (_name, kind, status, arrange) => {
    await arrange();
    expect((await start(owner, p, kind)).status).toBe(status);
    expect([await permissions(), requests]).toEqual([[], []]);
  });
  it("is not given to a signed-out visitor, another applicant or another school's address", async () => {
    await makeTenant(`${slug}b`);
    expect((await start(null, p, "initial")).status).toBe(401);
    expect((await start(other, p, "initial")).status).toBe(403);
    expect((await start(owner, { ...p, tenant: `${slug}b` }, "initial")).status).toBe(404);
    expect([await permissions(), requests]).toEqual([[], []]);
  });
});

describe("what changes after the upload was allowed", () => {
  const changes: [string, Kind, number, () => Promise<unknown>][] = [
    ["the deadline passes", "initial", 403, () => setCycle({ deadlineAt: new Date(Date.now() - 1000) })],
    ["the phase closes", "initial", 403, () => setCycle({ phase: "screening" })],
    ["the team is no longer a finalist", "final", 403, () => setApp({ status: "withdrawn" })],
    ["the live final begins", "final", 403, () => setCycle({ phase: "final" })],
    ["the person loses their session", "initial", 401, () => db.delete(s.session).where(eq(s.session.userId, owner.id))],
    ["the entry gets another owner", "initial", 403, () => setApp({ leadUserId: other.id })],
  ];
  describe.each(changes)("%s", (_name, kind, status, change) => {
    it.each(["before the second request", "between its check and its save"])("%s: the entry keeps its deck", async (when) => {
      const { url } = await withDeck(kind);
      const uploadId = await sendDeck(owner, p, kind, newer);
      let before: Awaited<ReturnType<typeof row>>;
      if (when.startsWith("before")) {
        await change();
        before = await row();
      } else {
        const real = db.transaction.bind(db);
        vi.spyOn(db, "transaction").mockImplementationOnce((async (fn: never) => {
          await change();
          before = await row();
          return real(fn);
        }) as never);
      }
      const res = await finish(owner, p, uploadId);
      expect(res.status).toBe(status);
      expect(await row()).toEqual(before!);
      expect(before![`${kind}DeckUrl`]).toBe(url);
      const early = /session/.test(_name) || (when.startsWith("before") && /owner/.test(_name));
      // Someone who is signed out or may no longer touch the entry deletes nothing: the store
      // deletes that file by itself. In every other case the refused file is gone.
      expect(stored().filter((link) => link !== linkOf(url)).map((link) => expires.get(link))).toEqual(early ? [1] : []);
    });
  });
});

let release = () => {};
afterEach(() => release());
/** Holds the files of these entries or uploads that a check reads. Resolves when all have begun. */
function holdReads(...ids: string[]) {
  const held = new Promise<void>((r) => (release = r));
  const waitingFor = new Set(ids);
  return new Promise<void>((started) => {
    settings.before = ({ method, path }) => {
      const id = ids.find((i) => path.includes(i));
      if (method !== "GET" || !path.startsWith("/incoming/") || !id) return;
      waitingFor.delete(id);
      if (waitingFor.size === 0) started();
      return held;
    };
  });
}
/** Resolves when the last step of this upload has seen its file and waits for its turn. */
async function waitsForStorage(uploadId: string) {
  await vi.waitFor(() => expect(requests.some((r) => r.host === "vercel.com" && r.method === "GET" && r.path.includes(uploadId))).toBe(true));
  await new Promise((r) => setTimeout(r, 50));
}

describe("one check at a time for each account", () => {
  /** A second entry of the same person, in another year. */
  async function secondEntry() {
    const [tenant] = await db.select().from(s.tenants).where(eq(s.tenants.slug, slug));
    const nextYear = await makeCycle(tenant.id, { maxSlides: 5, year: cycle.year + 1 });
    const entry = await makeApp(nextYear, owner.id);
    made.push(entry.id);
    return { id: entry.id, params: { tenant: slug, id: entry.id } };
  }

  it("lets a second one for another entry wait, and accepts both", async () => {
    const second = await secondEntry();
    const uploads = [await sendDeck(owner, p, "initial", pdf), await sendDeck(owner, second.params, "initial", newer)];
    const started = holdReads(app.id);
    const first = finish(owner, p, uploads[0]);
    await started;
    const next = finish(owner, second.params, uploads[1]);
    await waitsForStorage(uploads[1]);
    expect((await row(second.id)).initialDeckUrl).toBeNull();
    release();
    expect((await first).status).toBe(200);
    const res = await next;
    expect(res.status, res.text).toBe(200);
    expect((await row(second.id)).initialDeckUrl).toBe(res.json.url);
  });

  it("attaches the newest of three decks sent to one entry, and is free afterwards", async () => {
    const ids = [await sendDeck(owner, p, "initial", pdf)];
    const started = holdReads(ids[0]);
    const answers = [finish(owner, p, ids[0])];
    await started;
    for (const file of [pdf, newer]) {
      ids.push(await sendDeck(owner, p, "initial", file));
      answers.push(finish(owner, p, ids.at(-1)!));
      await waitsForStorage(ids.at(-1)!);
    }
    // The second gives up its place to the third at once, while the first is still checked.
    const second = await answers[1];
    expect([second.status, second.json.error]).toEqual([429, expect.stringContaining("Your last deck is still being checked")]);
    release();
    expect((await answers[0]).status).toBe(409);
    const third = await answers[2];
    expect(third.status, third.text).toBe(200);
    expect((await row()).initialDeckUrl).toBe(third.json.url);
    await isDeck(third.json.url, newer);
    expect((await uploadDeck(owner, p, "initial", pdf)).status).toBe(200);
  });

  it("does not hold up the same person on another server process", async () => {
    const first = await sendDeck(owner, p, "initial", pdf);
    const started = holdReads(first);
    const running = finish(owner, p, first);
    await started;
    const second = await sendDeck(owner, p, "initial", newer);
    vi.resetModules();
    const elsewhere = await import("@/app/api/tenants/[tenant]/applications/[id]/deck/finish/route");
    expect(elsewhere.POST).not.toBe(finishRoute);
    const res = await call(elsewhere.POST, owner, p, { body: { uploadId: second } });
    expect(res.status, res.text).toBe(200);
    release();
    expect((await running).status).toBe(409);
    expect((await row()).initialDeckUrl).toBe(res.json.url);
  });

  it("lets two accounts be checked at once", async () => {
    const theirs = await makeApp(cycle, other.id);
    made.push(theirs.id);
    const q = { tenant: slug, id: theirs.id };
    const uploads = [await sendDeck(owner, p, "initial", pdf), await sendDeck(other, q, "initial", newer)];
    const started = holdReads(app.id, theirs.id);
    const both = [finish(owner, p, uploads[0]), finish(other, q, uploads[1])];
    await started;
    release();
    expect((await Promise.all(both)).map((r) => r.status)).toEqual([200, 200]);
  });

  it.each([
    ["a refused deck", 400, async () => sendDeck(owner, p, "initial", await makePdf(6))],
    ["a deck that never arrived", 409, async () => (await start(owner, p, "initial")).json.uploadId as string],
    ["a storage error", 503, async () => {
      const id = await sendDeck(owner, p, "initial", newer);
      settings.mode = "down";
      return id;
    }],
  ])("is free again after %s", async (_name, status, arrange) => {
    const upload = await arrange();
    expect((await finish(owner, p, upload)).status).toBe(status);
    settings.mode = "private";
    const next = await uploadDeck(owner, p, "initial", newer);
    expect(next.status, next.text).toBe(200);
  });
});

describe("the deadline and a check that takes time", () => {
  /** The check cannot read its file until the deadline has passed. */
  const finishAfter = (deadline: number) => {
    settings.before = ({ method, path }) =>
      method === "GET" && path.includes("/incoming/")
        ? new Promise((r) => setTimeout(r, Math.max(0, deadline + 50 - Date.now())))
        : undefined;
  };

  it("accepts a deck that arrived before the deadline and was checked after it", async () => {
    const uploadId = await sendDeck(owner, p, "initial", newer);
    const deadline = Date.now() + 1500;
    await setCycle({ deadlineAt: new Date(deadline) });
    finishAfter(deadline);
    const res = await finish(owner, p, uploadId);
    expect(Date.now()).toBeGreaterThan(deadline);
    expect(res.status, res.text).toBe(200);
    expect((await row()).initialDeckUrl).toBe(res.json.url);
  });

  it("refuses one that arrives late, whatever time the browser gives", async () => {
    const uploadId = await sendDeck(owner, p, "initial", newer);
    const deadline = new Date(Date.now() - 1);
    await setCycle({ deadlineAt: deadline });
    const early = new Date(deadline.getTime() - 60_000).toISOString();
    const res = await call(finishRoute, owner, p, { body: { uploadId, receivedAt: early, at: early } });
    expect([res.status, res.json.error]).toEqual([403, expect.stringContaining("deadline")]);
    expect((await row()).initialDeckUrl).toBeNull();
  });

  /** The first deck is being checked, and stays so until `release`. */
  async function checkingFirst() {
    const id = await sendDeck(owner, p, "initial", pdf);
    const started = holdReads(id);
    const answer = finish(owner, p, id);
    await started;
    return { answer };
  }
  const closeIn = async (ms: number) => {
    const deadline = Date.now() + ms;
    await setCycle({ deadlineAt: new Date(deadline) });
    return () => new Promise((r) => setTimeout(r, Math.max(0, deadline + 50 - Date.now())));
  };

  it("accepts a second deck that arrived in time and waited for the first one's check", async () => {
    const first = await checkingFirst();
    const uploadId = await sendDeck(owner, p, "initial", newer);
    const passed = await closeIn(1500);
    const second = finish(owner, p, uploadId);
    await waitsForStorage(uploadId);
    await passed();
    release();
    expect((await first.answer).status).toBe(409);
    const res = await second;
    expect(res.status, res.text).toBe(200);
    expect((await row()).initialDeckUrl).toBe(res.json.url);
    await isDeck(res.json.url, newer);
  });

  it("refuses a file sent after the deadline, even if the request for it came before", async () => {
    const first = await checkingFirst();
    const { json } = await start(owner, p, "initial");
    const passed = await closeIn(1000);
    const early = await finish(owner, p, json.uploadId);
    expect([early.status, early.json.error]).toEqual([409, expect.stringContaining("didn't arrive")]);
    await passed();
    expect((await send(owner, p, json.uploadUrl, newer)).status).toBe(200);
    release();
    expect((await first.answer).status).toBe(409);
    expect((await finish(owner, p, json.uploadId)).status).toBe(403);
    expect((await row()).initialDeckUrl).toBeNull();
  });

  it("uses the file that was there when the request came, not one sent while it waits", async () => {
    const first = await checkingFirst();
    const { json } = await start(owner, p, "initial");
    await send(owner, p, json.uploadUrl, pdf);
    const passed = await closeIn(1000);
    const waits = finish(owner, p, json.uploadId);
    await waitsForStorage(json.uploadId);
    await passed();
    expect((await send(owner, p, json.uploadUrl, newer)).status).toBe(400);
    release();
    await first.answer;
    const res = await waits;
    expect(res.status, res.text).toBe(200);
    await isDeck(res.json.url, pdf);
  });

  it("keeps the file while its upload can still be finished", async () => {
    const { json } = await start(owner, p, "initial");
    await send(owner, p, json.uploadUrl, pdf);
    const real = db.transaction.bind(db);
    vi.spyOn(db, "transaction").mockImplementationOnce((async (fn: never) => {
      await db.delete(s.session).where(eq(s.session.userId, owner.id));
      return real(fn);
    }) as never);
    expect((await finish(owner, p, json.uploadId)).status).toBe(401);
    expect(await permissions()).toHaveLength(1);
    expect((await send(owner, p, json.uploadUrl, newer)).status).toBe(400);
  });

  it("counts a request from when all of it is here", async () => {
    const uploadId = await sendDeck(owner, p, "initial", newer);
    const passed = await closeIn(1000);
    const slow = await hold(finishRoute, owner, p, { body: { uploadId } });
    await passed();
    const res = await slow.finish();
    expect([res.status, res.json.error]).toEqual([403, expect.stringContaining("deadline")]);
    expect((await row()).initialDeckUrl).toBeNull();
  });

  it("still refuses when an organizer closes applications during the check", async () => {
    const uploadId = await sendDeck(owner, p, "initial", newer);
    settings.before = async ({ method, path }) => {
      if (method === "GET" && path.includes("/incoming/")) await setCycle({ phase: "screening" });
    };
    expect((await finish(owner, p, uploadId)).status).toBe(403);
    expect((await row()).initialDeckUrl).toBeNull();
  });
});

describe("a stored file that is not a good deck", () => {
  const text = (t: string) => new Uint8Array(Buffer.from(t));
  const bad: [string, () => Promise<Bytes>, RegExp][] = [
    ["only claims to be a PDF", async () => text("<html>hello</html>"), /valid PDF/],
    ["has only the first bytes of a PDF", async () => text("%PDF-1.7 and then nothing"), /Could not read this PDF|no slides/],
    ["has too many slides", () => makePdf(6), /more than 5 slides/],
    ["has a page tree made to count for ever", async () => doublingPageTree(50), /Could not read this PDF/],
    ["contains a page tree that holds itself", async () => circularPageTree(), /Could not read this PDF/],
    ["unpacks to 1000 times its size", async () => compressedBomb(300), /Could not read this PDF/],
    ["runs its check out of memory", async () => tinyObjects(4_000_000), /Could not read this PDF/],
  ];
  it.each(bad)("%s: it is refused and deleted, and a retry works", async (_name, file, message) => {
    const { url, before } = await withDeck();
    const uploadId = await sendDeck(owner, p, "initial", await file());
    const res = await finish(owner, p, uploadId);
    expect([res.status, res.json.error]).toEqual([400, expect.stringMatching(message)]);
    expect(await row()).toEqual(before);
    expect(stored()).toEqual([linkOf(url)]);
    await isDeck(url, pdf);
    const retry = await uploadDeck(owner, p, "initial", newer);
    expect(retry.status).toBe(200);
    await isDeck(retry.json.url, newer);
  });

  it("waits while other checks run, and if there are too many it can be tried again", async () => {
    const { before } = await withDeck();
    const uploadId = await sendDeck(owner, p, "initial", newer);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const others = Array.from({ length: 8 }, (_, i) => whenPdfCheckIsFree(`account ${i}`, () => held));
    const busy = await finish(owner, p, uploadId);
    expect([busy.status, busy.json.error]).toEqual([503, expect.stringContaining("Please try again")]);
    expect(await row()).toEqual(before);
    release();
    await Promise.all(others);
    expect((await finish(owner, p, uploadId)).status).toBe(200);
  });

  it("never arrived: nothing changes, and it can still arrive", async () => {
    const { before } = await withDeck();
    const { json } = await start(owner, p, "initial");
    const res = await finish(owner, p, json.uploadId);
    expect([res.status, res.json.error]).toEqual([409, "Your deck didn't arrive. Please try again."]);
    expect(await row()).toEqual(before);
    await send(owner, p, json.uploadUrl, newer);
    expect((await finish(owner, p, json.uploadId)).status).toBe(200);
  });

  it("was abandoned: the entry is unchanged and the store deletes the file by itself", async () => {
    const { before } = await withDeck();
    await sendDeck(owner, p, "initial", newer);
    expect(await row()).toEqual(before);
    expect(incoming().map((link) => expires.get(link))).toEqual([1]);
  });
});

describe("a permission", () => {
  it("cannot be used by someone else, or for another entry", async () => {
    const mine = await makeApp(cycle, owner.id);
    const theirs = await makeApp(cycle, other.id);
    const uploadId = await sendDeck(owner, p, "initial", newer);
    const rows = () => Promise.all([row(), row(mine.id), row(theirs.id)]);
    const before = await rows();
    expect((await finish(null, p, uploadId)).status).toBe(401);
    expect((await finish(other, p, uploadId)).status).toBe(403);
    expect((await finish(other, { ...p, id: theirs.id }, uploadId)).status).toBe(409);
    expect((await finish(owner, { ...p, id: mine.id }, uploadId)).status).toBe(409);
    for (const id of [undefined, null, "", 7, { id: uploadId }, `incoming/${app.id}-initial-${uploadId}.pdf`]) {
      expect((await finish(owner, p, id)).status).toBe(409);
    }
    expect(await rows()).toEqual(before);
    // Refusing them did not spoil it for its owner.
    expect((await finish(owner, p, uploadId)).status).toBe(200);
  });

  it("does not pass to the next owner of the entry", async () => {
    const uploadId = await sendDeck(owner, p, "initial", newer);
    await setApp({ leadUserId: other.id });
    expect((await finish(other, p, uploadId)).status).toBe(409);
    expect((await row()).initialDeckUrl).toBeNull();
  });

  it("stays with the kind of deck it was given for", async () => {
    await setApp({ status: "finalist", submittedAt: new Date() });
    await setCycle({ phase: "open" });
    const uploadId = await sendDeck(owner, p, "initial", newer);
    const res = await call(finishRoute, owner, p, { body: { uploadId, kind: "final" } });
    expect(res.status).toBe(200);
    expect([(await row()).finalDeckUrl, (await row()).initialDeckUrl]).toEqual([null, res.json.url]);
  });

  it("works once, and an old one does nothing", async () => {
    const first = await start(owner, p, "initial");
    await send(owner, p, first.json.uploadUrl, pdf);
    const second = await sendDeck(owner, p, "initial", newer);
    expect((await finish(owner, p, first.json.uploadId)).status).toBe(409);
    const res = await finish(owner, p, second);
    expect(res.status).toBe(200);
    const before = await row();
    // The first link still works at the store for a few minutes, but leads nowhere.
    await send(owner, p, first.json.uploadUrl, pdf);
    for (const id of [first.json.uploadId, second]) expect((await finish(owner, p, id)).status).toBe(409);
    expect(await row()).toEqual(before);
    await isDeck(res.json.url, newer);
  });

  it("used twice at once attaches one file", async () => {
    const uploadId = await sendDeck(owner, p, "initial", newer);
    const both = await Promise.all([finish(owner, p, uploadId), finish(owner, p, uploadId)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const url = (await row()).initialDeckUrl!;
    expect(url).toBe(both.find((r) => r.status === 200)!.json.url);
    await isDeck(url, newer);
    expect(stored()).toEqual([linkOf(url)]);
    expect((await finish(owner, p, uploadId)).status).toBe(409);
  });

  it("used twice, both past their check, attaches one file", async () => {
    const uploadId = await sendDeck(owner, p, "initial", newer);
    const real = db.transaction.bind(db);
    let inner!: Awaited<ReturnType<typeof finish>>;
    vi.spyOn(db, "transaction").mockImplementationOnce((async (fn: never) => {
      inner = await finish(owner, p, uploadId);
      return real(fn);
    }) as never);
    const outer = await finish(owner, p, uploadId);
    expect([inner.status, outer.status]).toEqual([200, 409]);
    expect((await row()).initialDeckUrl).toBe(inner.json.url);
    expect(stored()).toEqual([linkOf(inner.json.url)]);
  });
});

describe("two uploads at once", () => {
  it("leave one valid deck", async () => {
    const [a, b] = await Promise.all([start(owner, p, "initial"), start(owner, p, "initial")]);
    expect([a.status, b.status]).toEqual([200, 200]);
    await Promise.all([send(owner, p, a.json.uploadUrl, pdf), send(owner, p, b.json.uploadUrl, newer)]);
    const done = await Promise.all([finish(owner, p, a.json.uploadId), finish(owner, p, b.json.uploadId)]);
    expect(done.map((r) => r.status).sort()).toEqual([200, 409]);
    const won = done.findIndex((r) => r.status === 200);
    expect((await row()).initialDeckUrl).toBe(done[won].json.url);
    expect((await row()).initialDeckSlideCount).toBe([1, 2][won]);
    await isDeck(done[won].json.url, [pdf, newer][won]);
  });
});

describe("a deck that was checked", () => {
  it("cannot be swapped while the link still works", async () => {
    const { json } = await start(owner, p, "initial");
    await send(owner, p, json.uploadUrl, newer);
    const res = await finish(owner, p, json.uploadId);
    const evil = new Uint8Array(Buffer.from("<script>evil</script>"));
    expect((await send(owner, p, json.uploadUrl, evil)).status).toBe(200);
    expect((await finish(owner, p, json.uploadId)).status).toBe(409);
    await isDeck(res.json.url, newer);
  });

  it("is what gets saved, even if the stored file changes during the check", async () => {
    const uploadId = await sendDeck(owner, p, "initial", newer);
    const [link] = incoming();
    settings.before = ({ method }) => method === "PUT" && files.set(link, Buffer.from("evil"));
    const res = await finish(owner, p, uploadId);
    expect(res.status).toBe(200);
    await isDeck(res.json.url, newer);
  });
});

describe("the old way of uploading", () => {
  it("sending the file to the app attaches nothing in production", async () => {
    const form = new FormData();
    form.set("kind", "initial");
    form.set("file", new File([pdf], "deck.pdf", { type: "application/pdf" }));
    const res = await call(deckRoute.POST, owner, p, { form });
    expect([res.status, res.json.error]).toEqual([400, "Please reload the page and upload your deck again."]);
    expect(await row()).toEqual(app);
    expect(stored()).toEqual([]);
  });

  it("the local development route does not exist in production, and does not read the file", async () => {
    const { json } = await start(owner, p, "initial");
    for (const env of [{}, { VERCEL_ENV: "preview" }, { BLOB_READ_WRITE_TOKEN: undefined }]) {
      deployed(env);
      const pull = vi.fn();
      const req = new NextRequest(`${BASE}/x?upload=${json.uploadId}`, {
        method: "PUT", body: new ReadableStream({ pull }, { highWaterMark: 0 }), duplex: "half",
      } as ConstructorParameters<typeof NextRequest>[1]);
      actAs(owner);
      expect((await deckRoute.PUT(req, { params: Promise.resolve(p) })).status).toBe(404);
      expect(pull).not.toHaveBeenCalled();
    }
  });

  it("an entry cannot be given a link to a stored file by saving the form", async () => {
    await sendDeck(owner, p, "initial", newer);
    await call(patchApp, owner, p, { method: "PATCH", body: { initialDeckUrl: "/api/uploads/x.pdf", finalDeckUrl: "/x" } });
    expect([(await row()).initialDeckUrl, (await row()).finalDeckUrl]).toEqual([null, null]);
  });
});

describe("local development without a store", () => {
  beforeEach(() => vi.unstubAllEnvs());

  it("uploads through the app, with the same checks", async () => {
    const { json } = await start(owner, p, "initial");
    expect(json.uploadUrl).toBe(`/api/tenants/${slug}/applications/${app.id}/deck?upload=${json.uploadId}`);
    expect((await send(null, p, json.uploadUrl, newer)).status).toBe(401);
    expect((await send(other, p, json.uploadUrl, newer)).status).toBe(403);
    expect((await send(owner, p, json.uploadUrl, new Uint8Array(20 * MB + 1))).status).toBe(413);
    expect((await send(owner, p, json.uploadUrl, newer)).status).toBe(200);
    expect((await send(owner, p, json.uploadUrl, pdf)).status).toBe(409);
    const res = await finish(owner, p, json.uploadId);
    expect(res.status).toBe(200);
    await isDeck(res.json.url, newer);
    expect((await uploadDeck(owner, p, "initial", new Uint8Array(Buffer.from("not a pdf")))).status).toBe(400);
    await isDeck((await row()).initialDeckUrl!, newer);
    expect((await fs.readdir(path.resolve(".local-uploads", "incoming"))).filter((f) => f.startsWith(app.id))).toEqual([]);
    expect(requests).toEqual([]);
  });
});

describe("the browser's part", () => {
  let sentToApp: string[];
  beforeEach(() => {
    sentToApp = [];
    vi.stubGlobal("fetch", async (url: string, init: { method: string; body: never; headers: Record<string, string> }) => {
      if (url.startsWith("https://vercel.com/")) return fromBrowser(url, init);
      sentToApp.push(String(init.body));
      const handler = url.endsWith("/finish") ? finishRoute : deckRoute.POST;
      const { status, text } = await call(handler, owner, p, { body: JSON.parse(init.body) });
      return new Response(text, { status });
    });
  });
  const asFile = (bytes: Bytes) => new File([bytes], "deck.pdf", { type: "application/pdf" });
  const upload = (bytes: Bytes) => uploadInBrowser(slug, app.id, "initial", asFile(bytes));

  it("sends the app only two short messages", async () => {
    const res = await upload(newer);
    expect(res).toMatchObject({ ok: true, slideCount: 2, filename: "deck.pdf" });
    expect(sentToApp.map((b) => Object.keys(JSON.parse(b)))).toEqual([["kind", "filename"], ["uploadId"]]);
  });

  it("explains a failure, leaves the earlier deck, and works on the next try", async () => {
    const { before } = await withDeck();
    settings.failUploads = 1;
    const failed = await upload(newer);
    expect(failed).toEqual({
      ok: false, canRetry: true,
      error: "Your deck didn't upload, so nothing has changed. Check your connection and try again.",
    });
    expect(await row()).toEqual(before);
    expect(await upload(newer)).toMatchObject({ ok: true, slideCount: 2 });
  });

  it("offers no retry for a file that will never be accepted", async () => {
    expect(await upload(new Uint8Array(20 * MB + 1))).toMatchObject({ ok: false, canRetry: false });
    expect(sentToApp).toEqual([]);
    expect(await upload(await makePdf(6))).toMatchObject({
      ok: false, canRetry: false, error: expect.stringContaining("more than 5 slides"),
    });
  });

  it("says that a deck is still waiting to be checked", async () => {
    const first = await sendDeck(owner, p, "initial", pdf);
    const started = holdReads(first);
    const running = finish(owner, p, first);
    await started;
    const said = await new Promise<string>((resolve) => {
      const done = uploadInBrowser(slug, app.id, "initial", asFile(newer), () => {
        resolve("still checking");
        release();
      });
      done.then((r) => resolve(JSON.stringify(r)));
    });
    expect(said).toBe("still checking");
    await running;
    await vi.waitFor(async () => expect((await row()).initialDeckSlideCount).toBe(2), 5000);
  });

  it("does not say so for an ordinary upload", async () => {
    const onSlow = vi.fn();
    await uploadInBrowser(slug, app.id, "initial", asFile(newer), onSlow);
    await new Promise((r) => setTimeout(r, 3200));
    expect(onSlow).not.toHaveBeenCalled();
  });

  it("offers a retry when storage is down", async () => {
    settings.mode = "down";
    expect(await upload(newer)).toMatchObject({ ok: false, canRetry: true, error: expect.stringContaining("Your entry hasn't changed") });
  });
});
