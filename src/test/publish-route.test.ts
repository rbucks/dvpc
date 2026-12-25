import { expect, it } from "vitest";
import { call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, verifiedUser } from "./helpers";
import { PATCH as cycles } from "@/app/api/tenants/[tenant]/admin/cycles/route";
import { POST as results } from "@/app/api/tenants/[tenant]/admin/results/route";

it("results are published and taken back only through the winners check", async () => {
  const p = { tenant: "publish" };
  const cycle = await makeCycle((await makeTenant(p.tenant)).id, { phase: "final" });
  const boss = await verifiedUser("boss@school.edu");
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  const app = await makeApp(cycle, boss.id, { status: "finalist" });
  const row = async () => (await db.select().from(s.cycles).where(eq(s.cycles.id, cycle.id)))[0];
  const patch = (body: object) => call(cycles, boss, p, { method: "PATCH", body: { cycleId: cycle.id, ...body } });

  for (const resultsPublished of [true, false, null, "true"]) {
    const before = await row();
    const res = await patch({ resultsPublished, venue: "Elsewhere" });
    expect(res.status).toBe(400);
    expect(res.json.error).toContain("Deliberation & Results");
    // The whole request is refused, not just that part.
    expect(await row()).toEqual(before);
  }
  expect((await patch({ venue: "Diablo Room" })).status).toBe(200);
  expect((await row()).venue).toBe("Diablo Room");

  const publish = (on: boolean) => call(results, boss, p, {
    body: { cycleId: cycle.id, firstPlaceId: app.id, secondPlaceId: null, thirdPlaceId: null, peoplesChoiceId: null, publish: on },
  });
  expect((await publish(true)).status).toBe(200);
  expect((await row()).resultsPublished).toBe(true);
  expect((await publish(false)).status).toBe(200);
  expect((await row()).resultsPublished).toBe(false);
});
