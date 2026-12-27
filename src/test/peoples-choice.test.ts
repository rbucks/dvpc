import { beforeEach, expect, it } from "vitest";
import { GET as deliberation } from "@/app/api/tenants/[tenant]/admin/deliberation/route";
import { POST as results } from "@/app/api/tenants/[tenant]/admin/results/route";
import { pickWinner, selectedWinners } from "@/lib/domain/award-picks";
import { call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, verifiedUser } from "./helpers";

let n = 0;
let slug: string;
let admin: Awaited<ReturnType<typeof verifiedUser>>;
let cycle: Awaited<ReturnType<typeof makeCycle>>;
let alpha: string;
let beta: string;

beforeEach(async () => {
  slug = `choice${++n}`;
  const tenant = await makeTenant(slug);
  cycle = await makeCycle(tenant.id, { phase: "final", peoplesChoiceOpen: true });
  admin = await verifiedUser(`organizer${n}@school.edu`);
  await makeRole(cycle, admin.email, "admin", { userId: admin.id });
  alpha = (await makeApp(cycle, admin.id, { status: "finalist", businessName: "Alpha" })).id;
  beta = (await makeApp(cycle, admin.id, { status: "finalist", businessName: "Beta" })).id;
});

let voter = 0;
async function votes(applicationId: string, count: number) {
  for (let i = 0; i < count; i++) {
    await db.insert(s.audienceVotes).values({
      id: `v${++voter}`, tenantId: cycle.tenantId, cycleId: cycle.id, applicationId,
      voterTokenHash: `voter-${voter}`,
    });
  }
}
const load = async () => (await call(deliberation, admin, { tenant: slug })).json;
/** What the dropdown shows, given an unsaved pick or null. */
const selectedPeoplesChoice = (data: Awaited<ReturnType<typeof load>>, pick: string | null) =>
  selectedWinners(data, pick === null ? null : pickWinner(null, cycle.id, "peoplesChoice", pick))
    .peoplesChoice;
const save = (peoplesChoiceId: string | null, publish: boolean) =>
  call(results, admin, { tenant: slug }, {
    body: {
      cycleId: cycle.id, firstPlaceId: null, secondPlaceId: null, thirdPlaceId: null,
      peoplesChoiceId, publish,
    },
  });
const winners = async () =>
  (await db.select().from(s.applications).where(eq(s.applications.cycleId, cycle.id)))
    .filter((a) => a.isPeoplesChoiceWinner).map((a) => a.businessName);

it("does not publish an early leader the organizer never chose", async () => {
  await votes(alpha, 1);
  const onOpen = selectedPeoplesChoice(await load(), null);
  await votes(beta, 3);
  // The old screen carried its first value over as if it had been picked.
  const onPublish = selectedPeoplesChoice(await load(), onOpen || null);
  await save(onPublish || null, true);
  expect(await winners()).toEqual([]);
});

it("keeps a saved choice other than the leader through a reload and publishing", async () => {
  await votes(alpha, 3);
  await votes(beta, 1);
  expect(selectedPeoplesChoice(await load(), beta)).toBe(beta);
  await save(beta, false);
  await votes(alpha, 1);
  const reloaded = selectedPeoplesChoice(await load(), null);
  expect(reloaded).toBe(beta);
  await save(reloaded, true);
  expect(await winners()).toEqual(["Beta"]);
  expect(selectedPeoplesChoice(await load(), null)).toBe(beta);
});

it("keeps a saved choice of nobody", async () => {
  await votes(alpha, 2);
  await save(alpha, false);
  await save(null, false);
  expect(selectedPeoplesChoice(await load(), null)).toBe("");
});
