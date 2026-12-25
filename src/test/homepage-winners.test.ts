import { expect, it } from "vitest";
import { call, makeApp, makeCycle, makeRole, makeTenant, renderedText, verifiedUser } from "./helpers";
import { POST as results } from "@/app/api/tenants/[tenant]/admin/results/route";
import { GET as publicInfo } from "@/app/api/tenants/[tenant]/public/route";
import { MarketingSite } from "@/components/MarketingSite";

let n = 0;
it.each([
  ["a place", "Alpha", ["1st", "People's Choice"], []],
  ["no place", "Beta", ["1st"], ["People's Choice"]],
])("the homepage shows People's Choice for a team with %s", async (_what, choice, onAlpha, onBeta) => {
  const p = { tenant: `home${++n}` };
  const tenant = await makeTenant(p.tenant);
  const cycle = await makeCycle(tenant.id, { phase: "final" });
  const boss = await verifiedUser(`boss${n}@school.edu`);
  await makeRole(cycle, boss.email, "admin", { userId: boss.id });
  const teams = {
    Alpha: await makeApp(cycle, boss.id, { status: "finalist", businessName: "Alpha" }),
    Beta: await makeApp(cycle, boss.id, { status: "finalist", businessName: "Beta" }),
  };
  const res = await call(results, boss, p, {
    body: {
      cycleId: cycle.id, firstPlaceId: teams.Alpha.id, secondPlaceId: null, thirdPlaceId: null,
      peoplesChoiceId: teams[choice as "Alpha"].id, publish: true,
    },
  });
  expect(res.status).toBe(200);

  const home = renderedText(await MarketingSite({ tenant }));
  // Each card is its class, its badges and then the team's name.
  const badges = (team: string) => {
    const lines = home.slice(0, home.indexOf(`\n${team}\n`)).split("\n");
    const card = lines.slice(lines.findLastIndex((l) => l.startsWith("finalist ")) + 1);
    return card.filter((l) => l !== "rank-badge").map((l) => l.split(" ·")[0].replace(" Place", ""));
  };
  expect(badges("Alpha")).toEqual(onAlpha);
  expect(badges("Beta")).toEqual(onBeta.length ? onBeta : ["Finalist"]);
  const listed = Object.values((await call(publicInfo, null, p)).json.publishedFinalistsByCycle).flat() as
    { businessName: string; isPeoplesChoiceWinner: boolean }[];
  expect(listed.filter((t) => t.isPeoplesChoiceWinner).map((t) => t.businessName)).toEqual([choice]);
});
