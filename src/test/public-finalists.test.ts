import { beforeAll, describe, expect, it } from "vitest";
import {
  actAs, call, db, eq, findProps, makeApp, makeCycle, makeTenant, renderedText, s, verifiedUser,
} from "./helpers";
import * as vote from "@/app/api/tenants/[tenant]/vote/route";
import { GET as publicInfo } from "@/app/api/tenants/[tenant]/public/route";
import VotePage from "@/app/[tenant]/vote/page";
import { MarketingSite } from "@/components/MarketingSite";

const SECRETS = ["Delta Grounds", "Coffee cart", "Founder Person"];
const params = { tenant: "finals" };
let tenant: Awaited<ReturnType<typeof makeTenant>>;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let app: Awaited<ReturnType<typeof makeApp>>;

beforeAll(async () => {
  tenant = await makeTenant("finals");
  cycle = await makeCycle(tenant.id);
  const lead = await verifiedUser("lead@school.edu");
  app = await makeApp(cycle, lead.id, { status: "finalist" });
});

async function setCycle(values: Partial<typeof s.cycles.$inferInsert>) {
  await db.update(s.cycles).set(values).where(eq(s.cycles.id, cycle.id));
}

/** Everything a signed-out visitor is sent, as text. */
async function publicOutputs() {
  const api = await call(vote.GET, null, params);
  const info = await call(publicInfo, null, params);
  actAs(null);
  const page = findProps(await VotePage({ params: Promise.resolve(params) }), "VoteBallotClient");
  const home = await MarketingSite({ tenant });
  return {
    api: api.text,
    info: info.text,
    page: JSON.stringify(page),
    home: renderedText(home),
  };
}

const hidden = [
  { phase: "upcoming" }, { phase: "open" }, { phase: "screening" }, { phase: "completed" },
] as const;
const shown = [
  { phase: "mentoring" }, { phase: "final" }, { phase: "completed", resultsPublished: true },
] as const;

describe("finding 4: finalists stay private until announced", () => {
  for (const peoplesChoiceOpen of [false, true]) {
    for (const c of hidden) {
      it(`${c.phase}, voting ${peoplesChoiceOpen ? "open" : "closed"}: nothing is public`, async () => {
        await setCycle({ resultsPublished: false, peoplesChoiceOpen, ...c });
        for (const [where, text] of Object.entries(await publicOutputs())) {
          for (const secret of SECRETS) expect(text, where).not.toContain(secret);
        }
        const res = await call(vote.POST, null, params, { body: { applicationId: app.id } });
        expect(res.status).toBe(403);
        expect(res.text).not.toContain("Delta Grounds");
      });
    }
  }

  for (const c of shown) {
    it(`${c.phase}${"resultsPublished" in c ? " and published" : ""}: ballot and homepage both show them`, async () => {
      await setCycle({ resultsPublished: false, peoplesChoiceOpen: false, ...c });
      const out = await publicOutputs();
      for (const where of ["api", "page", "home"] as const) {
        for (const secret of SECRETS) expect(out[where], where).toContain(secret);
      }
    });
  }

  it("still accepts a vote in the final", async () => {
    await setCycle({ phase: "final", resultsPublished: false, peoplesChoiceOpen: true });
    const res = await call(vote.POST, null, params, { body: { applicationId: app.id } });
    expect(res.status).toBe(200);
  });
});
