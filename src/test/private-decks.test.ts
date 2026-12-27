import fs from "fs/promises";
import path from "path";
import { put } from "@vercel/blob";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as download } from "@/app/api/uploads/[...key]/route";
import { GET as getApp, PATCH as patchApp } from "@/app/api/tenants/[tenant]/applications/[id]/route";
import { GET as myApps } from "@/app/api/tenants/[tenant]/applications/route";
import { GET as adminApps } from "@/app/api/tenants/[tenant]/admin/applications/route";
import { GET as adminApp, PATCH as adminPatch } from "@/app/api/tenants/[tenant]/admin/applications/[id]/route";
import { POST as finalists } from "@/app/api/tenants/[tenant]/admin/finalists/route";
import { GET as judging } from "@/app/api/tenants/[tenant]/judging/route";
import { GET as screening } from "@/app/api/tenants/[tenant]/screening/route";
import { GET as publicInfo } from "@/app/api/tenants/[tenant]/public/route";
import ApplyPage from "@/app/[tenant]/apply/[id]/page";
import DashboardPage from "@/app/[tenant]/dashboard/page";
import JudgePage from "@/app/[tenant]/judge/page";
import ScreenPage from "@/app/[tenant]/screen/page";
import {
  deployed, files, linkTo, requests, resetFakeBlob, setStore, startFakeBlob, stopFakeBlob, STORE, TOKEN,
} from "./fake-blob";
import {
  actAs, BASE, call, db, eq, makeApp, makeCycle, makeRole, makeTenant, renderedText, s, testState, verifiedUser,
} from "./helpers";
import { finish, makePdf, sendDeck, uploadDeck, type Kind } from "./upload-steps";

type User = Awaited<ReturnType<typeof verifiedUser>>;
const RAW = /blob\.vercel-storage\.com|vercel_blob_rw|SuperSecret|vercel-blob-(delegation|signature)/;
const CHECK = linkTo("store-check.txt");
const UPLOADS = path.resolve(".local-uploads");
let n = 0;
let slug: string;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let who: Record<string, User | null>;
let app: Awaited<ReturnType<typeof makeApp>>;
let pdf: Uint8Array<ArrayBuffer>;
let logs: string[];

beforeAll(async () => {
  await startFakeBlob();
  pdf = await makePdf();
});
afterAll(async () => {
  await stopFakeBlob();
  for (let i = 1; i <= n; i++) await fs.rm(path.join(UPLOADS, `decks${i}`), { recursive: true, force: true });
});

beforeEach(async () => {
  resetFakeBlob();
  slug = `decks${++n}`;
  const tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id);
  const person = (name: string) => verifiedUser(`${name}${n}@school.edu`);
  const withRole = async (name: string, role: "admin" | "judge" | "screener", c = cycle) => {
    const u = await person(name);
    await makeRole(c, u.email, role, { userId: u.id, acceptedAt: new Date() });
    return u;
  };
  const elsewhere = await makeTenant(`elsewhere${n}`);
  const otherCycle = await makeCycle(elsewhere.id);
  who = {
    owner: await person("owner"),
    "another applicant": await person("applicant"),
    "an assigned screener": await withRole("assigned", "screener"),
    "an unassigned screener": await withRole("unassigned", "screener"),
    "a judge": await withRole("judge", "judge"),
    "an admin": await withRole("admin", "admin"),
    "another school's admin": await withRole("outsider", "admin", otherCycle),
    "a removed screener": await withRole("removed", "screener"),
    "a removed judge": await withRole("exjudge", "judge"),
    "a signed-out visitor": null,
  };
  await makeApp(otherCycle, who["another applicant"]!.id);
  app = await makeApp(cycle, who.owner!.id);
  for (const name of ["an assigned screener", "a removed screener"]) {
    await db.insert(s.screeningAssignments).values({
      id: `sa-${n}-${name}`, tenantId: tenant.id, cycleId: cycle.id,
      applicationId: app.id, screenerUserId: who[name]!.id,
    });
  }
  for (const name of ["a removed screener", "a removed judge"]) {
    await db.delete(s.cycleRoles).where(eq(s.cycleRoles.userId, who[name]!.id));
  }
  logs = [];
  for (const m of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, m).mockImplementation((...a) => void logs.push(a.map(String).join(" ")));
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const row = async () => (await db.select().from(s.applications).where(eq(s.applications.id, app.id)))[0];
const setStatus = (status: "draft" | "finalist" | "under_review") =>
  db
    .update(s.applications)
    .set({ status, submittedAt: status === "draft" ? null : new Date() })
    .where(eq(s.applications.id, app.id));
const upload = (kind: Kind) => uploadDeck(who.owner, { tenant: slug, id: app.id }, kind, pdf);
/** The decks in the store, without the file the app saves to see what kind of store it is. */
const decks = () => [...files.keys()].filter((link) => link !== CHECK);
async function open(user: User | null, url: string, headers: Record<string, string> = {}) {
  actAs(user);
  const key = new URL(url, BASE).pathname.replace(/^\/api\/uploads\//, "").split("/");
  const res = await download(new NextRequest(new URL(url, BASE), { headers }), {
    params: Promise.resolve({ key }),
  });
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
}
/** Uploads both decks through the real route, as the owner. */
async function bothDecks() {
  const initial = await upload("initial");
  expect(initial.status).toBe(200);
  await setStatus("finalist");
  const final = await upload("final");
  expect(final.status).toBe(200);
  return { initial: initial.json.url as string, final: final.json.url as string };
}

const MAY_OPEN: [string, Record<Kind, number>][] = [
  ["owner", { initial: 200, final: 200 }],
  ["another applicant", { initial: 403, final: 403 }],
  ["an assigned screener", { initial: 200, final: 200 }],
  // Even with the link: a screener opens only the entries assigned to them.
  ["an unassigned screener", { initial: 403, final: 403 }],
  // Existing rule: judges see the initial deck only until there is a final one.
  ["a judge", { initial: 403, final: 200 }],
  ["an admin", { initial: 200, final: 200 }],
  ["another school's admin", { initial: 403, final: 403 }],
  ["a removed screener", { initial: 403, final: 403 }],
  ["a removed judge", { initial: 403, final: 403 }],
  ["a signed-out visitor", { initial: 401, final: 401 }],
];

describe.each(["development", "production"])("who can open a deck in %s", (where) => {
  it("follows the same rules for both decks", async () => {
    if (where === "production") deployed();
    const url = await bothDecks();
    for (const kind of ["initial", "final"] as const) {
      expect(url[kind]).toMatch(/^\/api\/uploads\//);
      const before = requests.length;
      for (const [name, expected] of MAY_OPEN) {
        const res = await open(who[name], url[kind]);
        expect([name, kind, res.status]).toEqual([name, kind, expected[kind]]);
        if (res.status === 200) expect(res.body.equals(Buffer.from(pdf))).toBe(true);
      }
      const allowed = MAY_OPEN.filter(([, e]) => e[kind] === 200).length;
      // Someone who is refused never causes a read from storage.
      expect(requests.length - before).toBe(where === "production" ? allowed : 0);
    }
  });

  it("lets a judge open the initial deck of a finalist without a final one", async () => {
    if (where === "production") deployed();
    const { json } = await upload("initial");
    await setStatus("finalist");
    expect((await open(who["a judge"], json.url)).status).toBe(200);
  });
});

it("someone who is a screener and a judge gets what each role allows, and no more", async () => {
  const both = who["a judge"]!;
  await makeRole(cycle, both.email, "screener", { userId: both.id });
  const { json } = await upload("initial");
  const status = async (url: string) => (await open(both, url)).status;
  // Not a finalist and not assigned: neither role opens it.
  await setStatus("under_review");
  expect(await status(json.url)).toBe(403);
  // A judge opens a finalist's first deck until there is a final one.
  await setStatus("finalist");
  expect(await status(json.url)).toBe(200);
  const final = (await upload("final")).json.url;
  expect([await status(json.url), await status(final)]).toEqual([403, 200]);
  // The assignment adds the first deck.
  await db.insert(s.screeningAssignments).values({
    id: `sa-both-${n}`, tenantId: cycle.tenantId, cycleId: cycle.id, applicationId: app.id, screenerUserId: both.id,
  });
  expect([await status(json.url), await status(final)]).toEqual([200, 200]);
  await db.delete(s.screeningAssignments).where(eq(s.screeningAssignments.id, `sa-both-${n}`));
  expect(await status(json.url)).toBe(403);
});

describe("a deck in production", () => {
  beforeEach(() => deployed());

  it("is stored privately, so its raw link alone opens nothing", async () => {
    await bothDecks();
    expect(decks()).toHaveLength(2);
    for (const link of files.keys()) expect(link).toContain(`${STORE}.private.blob.vercel-storage.com/`);
    const uploads = requests.filter((r) => r.method === "PUT");
    expect(uploads.length).toBeGreaterThan(0);
    for (const r of uploads) expect(r.headers["x-vercel-blob-access"]).toBe("private");
    await expect(fs.access(path.join(UPLOADS, slug))).rejects.toThrow();
  });

  it("works with the store connection Vercel sets up by default, without a token", async () => {
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
    deployed({
      BLOB_READ_WRITE_TOKEN: undefined,
      BLOB_STORE_ID: `store_${STORE}`,
      VERCEL_OIDC_TOKEN: `e30.${payload}.sig`,
    });
    const res = await upload("initial");
    expect(res.status).toBe(200);
    expect((await open(who.owner, res.json.url)).status).toBe(200);
    const fromTheApp = requests.filter((r) => !r.path.includes("vercel-blob-signature"));
    expect(requests.length - fromTheApp.length).toBe(1);
    expect(fromTheApp.every((r) => r.headers.authorization?.startsWith("Bearer e30."))).toBe(true);
  });

  it("has headers that keep it out of every cache and stop content sniffing", async () => {
    const url = await bothDecks();
    const ok = await open(who.owner, url.initial);
    expect(ok.headers.get("content-type")).toBe("application/pdf");
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
    expect(ok.headers.get("content-disposition")).toBe("inline");
    expect(ok.headers.get("etag")).toBeNull();
    const refused = [
      await open(null, url.initial),
      await open(who["another applicant"], url.initial),
      await open(who.owner, "/api/uploads/none/such.pdf"),
      await open(who.owner, "/api/uploads/bad/%2e%2e"),
    ];
    expect(refused.map((r) => r.status)).toEqual([401, 403, 404, 400]);
    for (const r of [ok, ...refused]) expect(r.headers.get("cache-control")).toBe("private, no-store");
  });

  it.each([
    ["a plain request", {}],
    ["a conditional request", { "if-none-match": '"e1"', "if-modified-since": new Date().toUTCString() }],
    ["a range request", { range: "bytes=0-99" }],
  ] as [string, Record<string, string>][])("is refused on the next request after losing access: %s", async (_n, headers) => {
    const url = await bothDecks();
    const lose: [string, Kind, () => Promise<unknown>][] = [
      ["an assigned screener", "initial", () => db.delete(s.cycleRoles).where(eq(s.cycleRoles.userId, who["an assigned screener"]!.id))],
      ["a judge", "final", () => db.update(s.cycleRoles).set({ isActive: false }).where(eq(s.cycleRoles.userId, who["a judge"]!.id))],
      ["owner", "final", () => db.delete(s.session).where(eq(s.session.userId, who.owner!.id))],
    ];
    for (const [name, kind, loseAccess] of lose) {
      const allowed = await open(who[name], url[kind], headers);
      expect(allowed.status).toBe(200);
      expect(allowed.body.length).toBe(pdf.length);
      await loseAccess();
      const reads = requests.length;
      const after = await open(who[name], url[kind], headers);
      expect(after.status).toBe(name === "owner" ? 401 : 403);
      expect(after.body.toString()).not.toContain("%PDF");
      expect(requests.length).toBe(reads);
    }
  });
});

/** Everything that shows an entry, as the people who can see it. */
async function everythingShown() {
  const t = { tenant: slug };
  const id = { tenant: slug, id: app.id };
  const page = async (render: () => Promise<unknown>, user: User | null) => {
    actAs(user);
    return renderedText(await render());
  };
  const params = Promise.resolve(id);
  const [screener, judge, admin, owner] = [
    who["an assigned screener"], who["a judge"], who["an admin"], who.owner,
  ];
  const shown: Record<string, string> = {
    "entry api": (await call(getApp, owner, id)).text,
    "entries api": (await call(myApps, owner, t)).text,
    "admin list": (await call(adminApps, admin, t)).text,
    "admin csv": (await call(adminApps, admin, t, { search: "?format=csv" })).text,
    "admin entry": (await call(adminApp, admin, id)).text,
    "admin save": (await call(adminPatch, admin, id, { method: "PATCH", body: { deadlineOverrideUntil: null } })).text,
    "screening api": (await call(screening, screener, t)).text,
    "screening page": await page(() => ScreenPage({ params }), screener),
    "dashboard page": await page(() => DashboardPage({ params, searchParams: Promise.resolve({}) } as never), owner),
    "apply page": await page(() => ApplyPage({ params, searchParams: Promise.resolve({}) } as never), owner),
  };
  await setStatus("finalist");
  Object.assign(shown, {
    "judging api": (await call(judging, judge, t)).text,
    "judge page": await page(() => JudgePage({ params }), judge),
    "finalist page": await page(() => DashboardPage({ params, searchParams: Promise.resolve({}) } as never), owner),
    "finalists api": (await call(finalists, admin, t, {
      body: { action: "set_status", applicationId: app.id, status: "alternate", notify: true },
    })).text,
    "entry save": (await call(patchApp, owner, id, { method: "PATCH", body: { action: "withdraw" } })).text,
    "public api": (await call(publicInfo, null, t)).text,
    emails: JSON.stringify(testState.outbox),
    logs: logs.join("\n"),
  });
  return shown;
}

describe("raw storage links", () => {
  it("are never shown, and every viewer gets a link it can open", async () => {
    deployed();
    const { initial, final } = await bothDecks();
    await setStatus("draft");
    const shown = await everythingShown();
    for (const [place, text] of Object.entries(shown)) expect([place, text.match(RAW)?.[0]]).toEqual([place, undefined]);
    for (const place of ["entry api", "entries api", "admin list", "admin entry", "admin save", "screening api", "screening page", "dashboard page", "apply page"]) {
      expect([place, shown[place].includes(initial)]).toEqual([place, true]);
    }
    for (const place of ["judging api", "judge page", "finalist page", "finalists api"]) {
      expect([place, shown[place].includes(final)]).toEqual([place, true]);
    }
    expect(shown["admin csv"]).toContain(`${BASE}${final}`);
  });

  it("saved by an older version are not handed out or opened", async () => {
    const old = `https://${STORE}.public.blob.vercel-storage.com/abc/deck-Rand0m.pdf`;
    files.set(old, Buffer.from(pdf));
    await db.$client.query("UPDATE applications SET initial_deck_url = $1, final_deck_url = $1 WHERE id = $2", [old, app.id]);
    deployed();
    const shown = await everythingShown();
    for (const [place, text] of Object.entries(shown)) expect([place, text.match(RAW)?.[0]]).toEqual([place, undefined]);
    expect((await open(who.owner, "/api/uploads/abc/deck-Rand0m.pdf")).status).toBe(404);
  });
});

describe("storage that is not set up correctly", () => {
  const NO_STORE = { BLOB_READ_WRITE_TOKEN: undefined, BLOB_STORE_ID: undefined };
  const cases: [string, () => void, RegExp][] = [
    ["missing in production", () => deployed(NO_STORE), /private Blob store/i],
    ["missing in a preview deployment", () => deployed({ ...NO_STORE, VERCEL_ENV: "preview" }), /private Blob store/i],
    ["missing in a preview built in development mode", () => deployed({ ...NO_STORE, NODE_ENV: "development", VERCEL_ENV: "preview" }), /private Blob store/i],
    ["missing where the environment is unknown", () => deployed({ ...NO_STORE, NODE_ENV: undefined, VERCEL_ENV: undefined }), /private Blob store/i],
    ["public and refusing the upload", () => { deployed(); setStore("public-refuses"); }, /private Blob store/i],
    ["public and accepting the upload", () => { deployed(); setStore("public-accepts"); }, /public/i],
    ["refusing the token", () => { deployed(); setStore("denied"); }, /BLOB_READ_WRITE_TOKEN/],
    ["down", () => { deployed(); setStore("down"); }, /not available/i],
  ];
  for (const kind of ["initial", "final"] as const) {
    it.each(cases)(`fails a ${kind} upload before the browser sends anything: %s`, async (_name, arrange, advice) => {
      if (kind === "final") await setStatus("finalist");
      const before = await row();
      arrange();
      const res = await upload(kind).catch((e) => ({ status: "crashed", json: null, text: String(e) }));
      expect(await row()).toEqual(before);
      expect([...files.keys()]).toEqual([]);
      expect(requests.filter((r) => r.path.includes("vercel-blob-signature"))).toEqual([]);
      await expect(fs.access(path.join(UPLOADS, slug))).rejects.toThrow();
      expect(res.status).toBe(503);
      expect(res.json).toEqual({
        error: "We couldn't save your deck just now. Your entry hasn't changed. Please try again later, or contact the organizers if it keeps happening.",
        code: "STORAGE_UNAVAILABLE",
      });
      expect(logs.join("\n")).toMatch(advice);
      expect(logs.join("\n")).not.toMatch(RAW);
    });
  }

  it.each(["down", "denied", "public-refuses", "public-accepts"] as const)(
    "a store that becomes %s before the deck is attached changes nothing", async (mode) => {
      deployed();
      const params = { tenant: slug, id: app.id };
      const before = await row();
      const uploadId = await sendDeck(who.owner, params, "initial", pdf);
      setStore(mode);
      const res = await finish(who.owner, params, uploadId);
      expect([res.status, res.json.code]).toEqual([503, "STORAGE_UNAVAILABLE"]);
      expect(await row()).toEqual(before);
      expect([...files.keys()].filter((link) => link.includes(".public."))).toEqual([]);
      expect(logs.join("\n")).not.toMatch(RAW);
      setStore("private");
      expect((await finish(who.owner, params, uploadId)).status).toBe(200);
    }
  );

  it("fails a download with a plain message, and only for people allowed to see the deck", async () => {
    deployed();
    const { initial } = await bothDecks();
    setStore("down");
    const res = await open(who.owner, initial);
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body.toString()).not.toMatch(RAW);
    expect(logs.join("\n")).toMatch(/storage/i);
    expect(logs.join("\n")).not.toMatch(RAW);
    expect((await open(who["another applicant"], initial)).status).toBe(403);
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", undefined);
    expect((await open(who.owner, initial)).status).toBe(503);
  });

  it("never serves a local file in production", async () => {
    const { json } = await upload("initial");
    expect((await open(who.owner, json.url)).status).toBe(200);
    deployed();
    expect((await open(who.owner, json.url)).status).toBe(404);
  });
});

it("a storage call without the stand-in is stopped and reported", async () => {
  await stopFakeBlob();
  try {
    await expect(put("x.pdf", "x", { access: "public", token: TOKEN })).rejects.toThrow();
    expect(testState.blockedHosts.splice(0)).toEqual(["vercel.com"]);
  } finally {
    await startFakeBlob();
  }
});
