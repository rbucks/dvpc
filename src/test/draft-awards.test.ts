import { beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { File } from "buffer";
import fs from "fs/promises";
import path from "path";
import {
  actAs, call, db, eq, findProps, makeApp, makeCycle, makeRole, makeTenant, s, verifiedUser,
} from "./helpers";
import { LOCAL_UPLOAD_ROOT } from "@/lib/storage";
import { GET as listApps } from "@/app/api/tenants/[tenant]/applications/route";
import * as appRoute from "@/app/api/tenants/[tenant]/applications/[id]/route";
import { POST as uploadDeck } from "@/app/api/tenants/[tenant]/applications/[id]/deck/route";
import { POST as saveResults } from "@/app/api/tenants/[tenant]/admin/results/route";
import DashboardPage from "@/app/[tenant]/dashboard/page";

const params = { tenant: "awards" };
let lead: Awaited<ReturnType<typeof verifiedUser>>;
let admin: Awaited<ReturnType<typeof verifiedUser>>;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let app: Awaited<ReturnType<typeof makeApp>>;

beforeAll(async () => {
  const tenant = await makeTenant("awards");
  cycle = await makeCycle(tenant.id, { phase: "mentoring" });
  lead = await verifiedUser("winner@school.edu");
  admin = await verifiedUser("organizer@school.edu");
  await makeRole(cycle, admin.email, "admin");
  app = await makeApp(cycle, lead.id, { status: "finalist" });
});

async function pdfForm() {
  const doc = await PDFDocument.create();
  doc.addPage();
  const form = new FormData();
  form.set("kind", "final");
  form.set("file", new File([Buffer.from(await doc.save())], "deck.pdf") as unknown as Blob);
  return form;
}

type Award = { awardRank: unknown; isPeoplesChoiceWinner: unknown };

/** Every response that sends an applicant their own application. */
async function applicantViews(): Promise<Record<string, Award>> {
  const one = { ...params, id: app.id };
  const list = await call(listApps, lead, params);
  const get = await call(appRoute.GET, lead, one);
  const patch = (body: unknown) => call(appRoute.PATCH, lead, one, { method: "PATCH", body });
  const video = await patch({ youtubeVideoUrl: "https://youtu.be/x" });
  const confirm = await patch({ finalistAction: "confirm" });
  const deck = await call(uploadDeck, lead, one, { form: await pdfForm() });
  await fs.rm(path.join(LOCAL_UPLOAD_ROOT, "awards"), { recursive: true, force: true });
  actAs(lead);
  const page = findProps(
    await DashboardPage({ params: Promise.resolve(params), searchParams: Promise.resolve({}) }),
    "ApplicantDashboardClient"
  ) as unknown as { applications: Award[] };
  return {
    list: list.json.applications[0],
    get: get.json.application,
    video: video.json.application,
    confirm: confirm.json.application,
    deck: deck.json.application,
    page: page.applications[0],
  };
}

const award = (publish: boolean) =>
  call(saveResults, admin, params, {
    body: {
      cycleId: cycle.id, firstPlaceId: app.id, secondPlaceId: null, thirdPlaceId: null,
      peoplesChoiceId: app.id, publish,
    },
  });

describe("finding 5: draft awards", () => {
  it("are in no applicant response before results are published", async () => {
    expect((await award(false)).status).toBe(200);
    for (const [where, a] of Object.entries(await applicantViews())) {
      expect(a.awardRank, where).toBeNull();
      expect(a.isPeoplesChoiceWinner, where).toBe(false);
    }
  });

  it("are hidden from the withdrawal response too", async () => {
    const one = { ...params, id: app.id };
    const res = await call(appRoute.PATCH, lead, one, {
      method: "PATCH", body: { finalistAction: "withdraw" },
    });
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('"1st"');
    await db.update(s.applications).set({ status: "finalist" }).where(eq(s.applications.id, app.id));
  });

  it("are hidden from the response to an ordinary edit too", async () => {
    await db.update(s.cycles).set({ phase: "open" }).where(eq(s.cycles.id, cycle.id));
    const entry = await makeApp(cycle, lead.id, {
      status: "draft", awardRank: "1st", isPeoplesChoiceWinner: true,
    });
    const res = await call(appRoute.PATCH, lead, { ...params, id: entry.id }, {
      method: "PATCH", body: { businessName: "Renamed" },
    });
    expect(res.json.application).toMatchObject({
      businessName: "Renamed", awardRank: null, isPeoplesChoiceWinner: false,
    });
    await db.delete(s.applications).where(eq(s.applications.id, entry.id));
    await db.update(s.cycles).set({ phase: "mentoring" }).where(eq(s.cycles.id, cycle.id));
  });

  it("stay visible to an organizer", async () => {
    const res = await call(appRoute.GET, admin, { ...params, id: app.id });
    expect(res.json.application.awardRank).toBe("1st");
  });

  it("appear to the applicant once published", async () => {
    await award(true);
    // Finalist edits lock once the cycle completes, so check the read paths.
    const list = await call(listApps, lead, params);
    expect(list.json.applications[0]).toMatchObject({ awardRank: "1st", isPeoplesChoiceWinner: true });
    const get = await call(appRoute.GET, lead, { ...params, id: app.id });
    expect(get.json.application.awardRank).toBe("1st");
    actAs(lead);
    const page = findProps(
      await DashboardPage({ params: Promise.resolve(params), searchParams: Promise.resolve({}) }),
      "ApplicantDashboardClient"
    ) as unknown as { applications: Award[] };
    expect(page.applications[0].awardRank).toBe("1st");
  });
});
