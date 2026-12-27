import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as profile from "@/app/api/account/profile/route";
import * as accept from "@/app/api/invites/[token]/accept/route";
import * as sendOtp from "@/app/api/phone/send-otp/route";
import * as verifyOtp from "@/app/api/phone/verify-otp/route";
import * as schools from "@/app/api/platform/schools/route";
import * as platform from "@/app/api/platform/tenants/route";
import * as adminApp from "@/app/api/tenants/[tenant]/admin/applications/[id]/route";
import * as cyclesRoute from "@/app/api/tenants/[tenant]/admin/cycles/route";
import * as finalists from "@/app/api/tenants/[tenant]/admin/finalists/route";
import * as results from "@/app/api/tenants/[tenant]/admin/results/route";
import * as roster from "@/app/api/tenants/[tenant]/admin/roster/route";
import * as rosterEmail from "@/app/api/tenants/[tenant]/admin/roster/email/route";
import * as autoAssign from "@/app/api/tenants/[tenant]/admin/screening/auto-assign/route";
import * as settings from "@/app/api/tenants/[tenant]/admin/settings/route";
import * as appsRoute from "@/app/api/tenants/[tenant]/applications/route";
import * as appRoute from "@/app/api/tenants/[tenant]/applications/[id]/route";
import * as deck from "@/app/api/tenants/[tenant]/applications/[id]/deck/route";
import * as deckFinish from "@/app/api/tenants/[tenant]/applications/[id]/deck/finish/route";
import * as judging from "@/app/api/tenants/[tenant]/judging/[applicationId]/route";
import * as judgeRecuse from "@/app/api/tenants/[tenant]/judging/[applicationId]/recuse/route";
import * as screening from "@/app/api/tenants/[tenant]/screening/[assignmentId]/route";
import * as recuse from "@/app/api/tenants/[tenant]/screening/[assignmentId]/recuse/route";
import { newId } from "@/lib/id";
import { LOCAL_UPLOAD_ROOT } from "@/lib/storage";
import {
  call, db, eq, hold, makeApp, makeCycle, makeRole, makeTenant, ownerPaths, s, signUp,
  verifiedUser, type CallOptions,
} from "./helpers";
import { makePdf, removeIncoming, sendDeck } from "./upload-steps";

// Codes are turned off in the app. This keeps their code tested.
vi.mock("@/lib/phone-codes", () => ({ PHONE_CODES_ON: true }));

type User = { id: string; email: string; cookie: string };
type Role = "admin" | "judge" | "screener";
let n = 0;
let pdf: Uint8Array<ArrayBuffer>;

beforeAll(async () => {
  pdf = await makePdf();
});
afterEach(() => vi.restoreAllMocks());
const slugs: string[] = [];
const drafts: string[] = [];
afterAll(async () => {
  for (const slug of slugs) {
    await fsp.rm(path.join(LOCAL_UPLOAD_ROOT, slug), { recursive: true, force: true });
  }
  for (const id of drafts) await removeIncoming(id);
});

/** A school with an organizer, an entry, and one person who is about to lose access. */
async function world(kind: Role | "super" | "account") {
  const slug = `race${++n}`;
  slugs.push(slug);
  const p = { tenant: slug };
  const tenant = await makeTenant(slug, { customDomain: `${slug}.example.edu` });
  const cycle = await makeCycle(tenant.id, { maxSlides: 5 });
  const next = await makeCycle(tenant.id, { isActive: false, year: 2028 });
  const boss = await verifiedUser(`boss${n}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  const email = `person${n}@school.edu`;
  const person: User = kind === "account" ? await signUp(email) : await verifiedUser(email);
  const role =
    kind === "admin" || kind === "judge" || kind === "screener"
      ? ((await call(roster.POST, boss, p, { body: { email, role: kind } })).json
          .member as typeof s.cycleRoles.$inferSelect)
      : null;
  if (kind === "super") {
    await db.update(s.user).set({ isSuperAdmin: true }).where(eq(s.user.id, person.id));
  }
  const lead = kind === "account" ? person : await verifiedUser(`lead${n}@student.edu`);
  const app = await makeApp(cycle, lead.id, { status: "finalist" });
  const draft = await makeApp(cycle, lead.id);
  drafts.push(draft.id);
  const submitted = await makeApp(cycle, lead.id, { status: "submitted" });
  const withdrawn = await makeApp(cycle, lead.id, { status: "withdrawn" });
  const screener = await verifiedUser(`other${n}@school.edu`);
  await makeRole(cycle, screener.email, "screener", { userId: screener.id });
  const [assignment] = await db
    .insert(s.screeningAssignments)
    .values({
      id: newId("sa"), tenantId: tenant.id, cycleId: cycle.id, applicationId: app.id,
      screenerUserId: person.id,
    })
    .returning();
  const invite = await makeRole(cycle, `someone${n}@school.edu`, "judge");
  /** Takes the person's access away the way the app does it. */
  const lose = async () => {
    if (role) {
      const res = await call(roster.PATCH, boss, p, {
        method: "PATCH", body: { id: role.id, isActive: false },
      });
      expect(res.status).toBe(200);
    } else if (kind === "super") {
      await db.update(s.user).set({ isSuperAdmin: false }).where(eq(s.user.id, person.id));
    } else {
      expect((await prove()).status).toBe(200);
    }
  };
  const prove = kind === "account" ? await ownerPaths["password reset"](email) : async () => new Response();
  return {
    p, tenant, cycle, next, boss, person, role, app, draft, submitted, withdrawn, assignment, invite, lose,
  };
}
type World = Awaited<ReturnType<typeof world>>;

interface Request extends CallOptions {
  handler: unknown;
  params?: Record<string, string>;
}
interface Case {
  who: Role | "super" | "account";
  request: (w: World) => Request | Promise<Request>;
}
const scoresFor = (rubric: { key: string }[]) => Object.fromEntries(rubric.map((c) => [c.key, 5]));

const invite = (email: (w: World) => string): Case => ({
  who: "admin",
  request: (w) => ({ handler: roster.POST, body: { email: email(w), role: "admin" } }),
});
const finalistAction = (body: (w: World) => object): Case => ({
  who: "admin",
  request: (w) => ({ handler: finalists.POST, body: body(w) }),
});

/** One or more requests for every route that writes, named by file and method. */
const T = "tenants/[tenant]";
const cases: Record<string, Case> = {
  [`${T}/admin/roster POST, inviting their own address`]: invite((w) => w.person.email),
  [`${T}/admin/roster POST, inviting a second address`]: invite((w) => `second-${w.person.email}`),
  [`${T}/admin/roster PATCH, reactivating themselves`]: {
    who: "admin",
    request: (w) => ({
      handler: roster.PATCH, method: "PATCH", body: { id: w.role!.id, isActive: true },
    }),
  },
  [`${T}/admin/roster DELETE`]: {
    who: "admin",
    request: (w) => ({ handler: roster.DELETE, method: "DELETE", search: `?id=${w.invite.id}` }),
  },
  [`${T}/admin/roster/email POST`]: {
    who: "admin",
    request: async (w) => {
      const inviteEmail = { status: "failed" as const, at: new Date().toISOString(), attempt: "a", key: "k" };
      await db.update(s.cycleRoles).set({ inviteEmail }).where(eq(s.cycleRoles.id, w.invite.id));
      return { handler: rosterEmail.POST, body: { id: w.invite.id } };
    },
  },
  [`${T}/admin/settings PATCH`]: {
    who: "admin",
    request: () => ({ handler: settings.PATCH, method: "PATCH", body: { name: "Taken over" } }),
  },
  [`${T}/admin/settings PATCH, a former super-admin changing the domain`]: {
    who: "super",
    request: (w) => ({
      handler: settings.PATCH, method: "PATCH", body: { customDomain: `evil-${w.p.tenant}.example.com` },
    }),
  },
  [`${T}/admin/roster POST, a former super-admin inviting themselves`]: {
    who: "super",
    request: (w) => ({ handler: roster.POST, body: { email: w.person.email, role: "admin" } }),
  },
  ["platform/tenants POST"]: {
    who: "super",
    request: (w) => ({
      handler: platform.POST,
      body: { slug: `${w.p.tenant}-new`, name: "New School", shortName: "New" },
    }),
  },
  ["platform/schools POST"]: {
    who: "super",
    request: (w) => ({ handler: schools.POST, body: { name: `School of ${w.p.tenant}` } }),
  },
  ["platform/schools PATCH"]: {
    who: "super",
    request: () => ({
      handler: schools.PATCH, method: "PATCH", body: { action: "use", id: "school_4cd", isActive: false },
    }),
  },
  [`${T}/admin/finalists POST, set_status`]: finalistAction((w) => ({
    action: "set_status", applicationId: w.submitted.id, status: "finalist",
  })),
  [`${T}/admin/finalists POST, promote_alternate`]: finalistAction((w) => ({
    action: "promote_alternate", alternateApplicationId: w.submitted.id,
  })),
  [`${T}/admin/finalists POST, set_pitch_order`]: finalistAction((w) => ({
    action: "set_pitch_order", order: [w.app.id],
  })),
  [`${T}/admin/finalists POST, restore`]: finalistAction((w) => ({
    action: "restore", applicationId: w.withdrawn.id,
  })),
  [`${T}/admin/results POST`]: {
    who: "admin",
    request: (w) => ({
      handler: results.POST,
      body: {
        cycleId: w.cycle.id, firstPlaceId: w.app.id, secondPlaceId: null, thirdPlaceId: null,
        peoplesChoiceId: null, publish: true,
      },
    }),
  },
  [`${T}/admin/screening/auto-assign POST`]: {
    who: "admin",
    request: () => ({ handler: autoAssign.POST, body: { targetPerApplication: 2 } }),
  },
  [`${T}/admin/applications/[id] PATCH`]: {
    who: "admin",
    request: (w) => ({
      handler: adminApp.PATCH, method: "PATCH", params: { id: w.app.id },
      body: { deadlineOverrideUntil: "2099-01-01T00:00:00.000Z" },
    }),
  },
  [`${T}/admin/cycles POST`]: {
    who: "admin",
    request: () => ({
      handler: cyclesRoute.POST, body: { year: 2030, slug: "2030", title: "Taken", makeActive: true },
    }),
  },
  [`${T}/admin/cycles PATCH`]: {
    who: "admin",
    request: (w) => ({
      handler: cyclesRoute.PATCH, method: "PATCH", body: { cycleId: w.next.id, isActive: true },
    }),
  },
  [`${T}/screening/[assignmentId] PUT`]: {
    who: "screener",
    request: (w) => ({
      handler: screening.PUT, method: "PUT", params: { assignmentId: w.assignment.id },
      body: { scores: scoresFor(w.cycle.screeningRubric), submit: true },
    }),
  },
  [`${T}/screening/[assignmentId]/recuse POST`]: {
    who: "screener",
    request: (w) => ({
      handler: recuse.POST, params: { assignmentId: w.assignment.id },
      body: { reason: "I know them" },
    }),
  },
  [`${T}/judging/[applicationId] PUT`]: {
    who: "judge",
    request: (w) => ({
      handler: judging.PUT, method: "PUT", params: { applicationId: w.app.id },
      body: { scores: scoresFor(w.cycle.finalRubric), submit: true },
    }),
  },
  [`${T}/judging/[applicationId]/recuse POST`]: {
    who: "judge",
    request: (w) => ({
      handler: judgeRecuse.POST, params: { applicationId: w.app.id }, body: { reason: "I know them" },
    }),
  },
  ["account/profile PATCH"]: {
    who: "account",
    request: () => ({ handler: profile.PATCH, method: "PATCH", body: { name: "Stranger" } }),
  },
  ["phone/send-otp POST"]: {
    who: "account",
    request: () => ({ handler: sendOtp.POST, body: { phoneNumber: "+19255550188" } }),
  },
  ["phone/verify-otp POST"]: {
    who: "account",
    request: async (w) => {
      const phoneNumber = "+19255550188";
      const sent = await call(sendOtp.POST as never, w.person, {}, { body: { phoneNumber } });
      return { handler: verifyOtp.POST, body: { phoneNumber, code: sent.json.devCode } };
    },
  },
  ["invites/[token]/accept POST"]: {
    who: "account",
    request: async (w) => {
      await db.update(s.user).set({ emailVerified: true }).where(eq(s.user.id, w.person.id));
      return { handler: accept.POST, method: "POST", params: { token: w.invite.inviteToken! } };
    },
  },
  [`${T}/applications POST`]: {
    who: "account",
    request: () => ({
      handler: appsRoute.POST,
      body: { businessName: "Late", college: "DVC", enrollmentType: "credit" },
    }),
  },
  [`${T}/applications/[id] PATCH`]: {
    who: "account",
    request: (w) => ({
      handler: appRoute.PATCH, method: "PATCH", params: { id: w.draft.id },
      body: { businessName: "Changed" },
    }),
  },
  [`${T}/applications/[id] DELETE`]: {
    who: "account",
    request: (w) => ({ handler: appRoute.DELETE, method: "DELETE", params: { id: w.draft.id } }),
  },
  [`${T}/applications/[id]/deck POST`]: {
    who: "account",
    request: (w) => ({
      handler: deck.POST, params: { id: w.draft.id }, body: { kind: "initial", filename: "deck.pdf" },
    }),
  },
  [`${T}/applications/[id]/deck/finish POST`]: {
    who: "account",
    request: async (w) => ({
      handler: deckFinish.POST,
      params: { id: w.draft.id },
      body: { uploadId: await sendDeck(w.person, { ...w.p, id: w.draft.id }, "initial", pdf) },
    }),
  },
};

const TABLES = [
  s.user, s.phoneVerifications, s.tenants, s.tenantMemberships, s.cycles, s.cycleRoles,
  s.applications, s.applicationMembers, s.screeningAssignments, s.screeningScores, s.judgeScores,
  s.judgeRecusals, s.deckUploads, s.schoolOptions,
];
/** Everything these routes can change, so a refused request can be shown to change nothing. */
const contents = async () =>
  Promise.all(TABLES.map(async (t) => (await db.select().from(t)).map((r) => JSON.stringify(r)).sort()));

const refusal = (c: Case) => (c.who === "account" ? 401 : 403);

describe("a request under way when its sender loses access changes nothing", () => {
  const withBody = Object.entries(cases).filter(
    ([name]) => !/DELETE|accept/.test(name) // no body to hold back
  );
  it.each(withBody)("%s: the body arrives afterwards", async (_name, c) => {
    const w = await world(c.who);
    const { handler, params, ...opts } = await c.request(w);
    const held = await hold(handler as never, w.person, { ...w.p, ...params }, opts);
    await w.lose();
    const before = await contents();
    const res = await held.finish();
    expect(await contents()).toEqual(before);
    expect(res.status).toBe(refusal(c));
    expect(Object.keys(res.json)).toEqual(["error"]);
  });

  it.each(Object.entries(cases))("%s: between the check and the save", async (_name, c) => {
    const w = await world(c.who);
    const { handler, params, ...opts } = await c.request(w);
    const real = db.transaction.bind(db);
    let before: Awaited<ReturnType<typeof contents>> | null = null;
    vi.spyOn(db, "transaction").mockImplementationOnce((async (fn: never) => {
      await w.lose();
      before = await contents();
      return real(fn);
    }) as never);
    const res = await call(handler as never, w.person, { ...w.p, ...params }, opts);
    expect(before, "the route saved outside a transaction").not.toBeNull();
    expect(await contents()).toEqual(before);
    expect(res.status).toBe(refusal(c));
  });

  it.each(Object.entries(cases))("control, %s: works while access lasts", async (_name, c) => {
    const w = await world(c.who);
    const { handler, params, ...opts } = await c.request(w);
    const before = await contents();
    const res = await call(handler as never, w.person, { ...w.p, ...params }, opts);
    expect([200, 201], res.text).toContain(res.status);
    if (!/reactivating|own address/.test(_name)) expect(await contents()).not.toEqual(before);
  });
});

describe.each(Object.entries(ownerPaths))("when the owner takes an account back by %s", (_p, prepare) => {
  it.each(["account/profile PATCH", `${T}/applications/[id] PATCH`, `${T}/applications/[id]/deck POST`, `${T}/applications/[id]/deck/finish POST`])(
    "a held %s is refused and shows nothing",
    async (name) => {
      const w = await world("account");
      const { handler, params, ...opts } = await cases[name].request(w);
      const u = await signUp(`owner${++n}@school.edu`);
      await db.update(s.applications).set({ leadUserId: u.id }).where(eq(s.applications.id, w.draft.id));
      const prove = await prepare(u.email);
      const held = await hold(handler as never, u, { ...w.p, ...params }, opts);
      await prove();
      const before = await contents();
      const res = await held.finish();
      expect(await contents()).toEqual(before);
      expect(res.status).toBe(401);
    }
  );
});

describe("held invites", () => {
  it.each(["removed", "deactivated"])("give a %s admin nothing back", async (how) => {
    const w = await world("admin");
    const second = await verifiedUser(`also${n}@elsewhere.com`);
    const own = await hold(roster.POST, w.person, w.p, {
      body: { email: w.person.email, role: "admin" },
    });
    const other = await hold(roster.POST, w.person, w.p, { body: { email: second.email, role: "admin" } });
    if (how === "deactivated") await w.lose();
    else await call(roster.DELETE, w.boss, w.p, { method: "DELETE", search: `?id=${w.role!.id}` });
    expect([(await own.finish()).status, (await other.finish()).status]).toEqual([403, 403]);
    for (const u of [w.person, second]) {
      expect((await call(roster.GET, u, w.p)).status).toBe(403);
    }
  });
});

describe("a former super-admin who is still a school admin", () => {
  it("cannot finish changing the domain", async () => {
    const w = await world("super");
    await makeRole(w.cycle, w.person.email, "admin", { userId: w.person.id });
    const held = await hold(settings.PATCH, w.person, w.p, {
      method: "PATCH", body: { customDomain: "evil.example.com" },
    });
    await w.lose();
    expect((await held.finish()).status).toBe(403);
    const [t] = await db.select().from(s.tenants).where(eq(s.tenants.id, w.tenant.id));
    expect(t.customDomain).toBe(w.tenant.customDomain);
  });
});

describe("a judge score and a withdrawal", () => {
  it("a score that was under way is not stored for a team that has left", async () => {
    const w = await world("judge");
    const { handler, params, ...opts } = await cases[`${T}/judging/[applicationId] PUT`].request(w);
    const real = db.transaction.bind(db);
    vi.spyOn(db, "transaction").mockImplementationOnce((async (fn: never) => {
      await db.update(s.applications).set({ status: "withdrawn" }).where(eq(s.applications.id, w.app.id));
      return real(fn);
    }) as never);
    expect((await call(handler as never, w.person, { ...w.p, ...params }, opts)).status).toBe(404);
    expect(await db.select().from(s.judgeScores).where(eq(s.judgeScores.applicationId, w.app.id))).toEqual([]);
  });
});

describe("the list of routes", () => {
  const root = path.resolve("src/app/api");
  const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith("route.ts"));
  const source = (f: string) => fs.readFileSync(path.join(root, f), "utf8");

  it("has a case above for every method that can write", () => {
    const methods = files.flatMap((f) =>
      [...source(f).matchAll(/^export (?:async function|const) .*?\b(POST|PUT|PATCH|DELETE)\b/gm)].map(
        (m) => `${path.dirname(f)} ${m[1]}`
      )
    );
    const covered = new Set(Object.keys(cases).map((name) => name.split(",")[0]));
    // The auth library reads the body before it looks at the session; sign-in-race.test.ts
    // and phone-revocation.test.ts cover it. Anyone may vote, so no access can be lost.
    // Decks are sent to the app itself only in local development, which changes no rows;
    // deck-uploads.test.ts covers it.
    const open = ["auth/[...all] POST", `${T}/applications/[id]/deck PUT`, `${T}/vote POST`];
    expect(methods.filter((m) => !covered.has(m)).sort()).toEqual(open);
    expect(methods).toHaveLength(covered.size + open.length);
  });

  it("reads bodies only with the helpers that finish before the access check", () => {
    expect(files.filter((f) => /req\.(json|formData|text|arrayBuffer)\(/.test(source(f)))).toEqual([]);
    for (const f of files.filter((f) => /\bread(Json|Form|File)\(/.test(source(f)))) {
      for (const handler of source(f).split("export async function ").slice(1)) {
        const read = handler.search(/\bread(Json|Form|File)\(/);
        const check = handler.indexOf("getCaller()");
        if (read >= 0 && check >= 0) expect(read, f).toBeLessThan(check);
      }
    }
  });
});
