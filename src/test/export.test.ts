import { expect, it } from "vitest";
import { GET as listApps } from "@/app/api/tenants/[tenant]/admin/applications/route";
import { call, db, eq, makeApp, makeCycle, makeRole, makeTenant, s, verifiedUser } from "./helpers";

/** Reads a table back the way a spreadsheet does. */
function parse(text: string): string[][] {
  const rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const row = rows[rows.length - 1];
    const c = text[i];
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (text[i + 1] === '"') row[row.length - 1] += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") row.push("");
    else if (c === "\n") rows.push([""]);
    else row[row.length - 1] += c;
  }
  return rows;
}

it("an exported list of applications holds nothing that a spreadsheet would run", async () => {
  const tenant = await makeTenant("export");
  const cycle = await makeCycle(tenant.id);
  const admin = await verifiedUser("admin@export.edu");
  await makeRole(cycle, admin.email, "admin", { userId: admin.id });
  const lead = await verifiedUser("lead@export.edu");
  await db.update(s.user).set({ name: "@Lead" }).where(eq(s.user.id, lead.id));
  const app = await makeApp(cycle, lead.id, {
    businessName: "-20 Degrees",
    summary: '=HYPERLINK("http://evil.example","Ü, ok")\nsecond line',
    college: " ＝1+1",
    initialDeckSlideCount: 12,
    initialDeckUrl: null,
    externalDeckUrl: "\t=1+1",
  });
  await db.delete(s.applicationMembers).where(eq(s.applicationMembers.applicationId, app.id));
  await db.insert(s.applicationMembers).values({
    id: "am_export", applicationId: app.id, fullName: "+Ann", email: "ann@export.edu", college: "DVC", isLead: true,
  });

  const { res, text } = await call(listApps, admin, { tenant: "export" }, { search: "?format=csv" });
  expect(res.headers.get("content-type")).toContain("text/csv");
  const [header, row, ...rest] = parse(text.replace(/^\uFEFF/, ""));
  expect(rest).toEqual([]);
  const cell = Object.fromEntries(header.map((name, i) => [name, row[i]]));
  expect(cell).toMatchObject({
    "Business Name": "'-20 Degrees",
    "Lead Name": "'@Lead",
    "Lead Email": "lead@export.edu",
    "Lead Phone": "'+19255550123",
    College: "' ＝1+1",
    "Team Size": "1",
    "Team Members": "'+Ann <ann@export.edu>",
    Slides: "12",
    "Deck URL": "'\t=1+1",
    Summary: '\'=HYPERLINK("http://evil.example","Ü, ok")\nsecond line',
  });
});
