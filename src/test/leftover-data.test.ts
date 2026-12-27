import fs from "fs";
import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { db, eq, makeTenant, s } from "./helpers";

/*
 * The statements of "Leftover data from earlier versions" in RUNBOOK.md, section 7, run as
 * they are written there. The owner runs them on the live database, reads the counts, and
 * only then types COMMIT or ROLLBACK.
 */
const section = fs
  .readFileSync("RUNBOOK.md", "utf8")
  .split("### Leftover data from earlier versions")[1]
  .split("\n### ")[0];
const blocks = [...section.matchAll(/```sql\n([\s\S]*?)```/g)].map((m) => m[1]);
const [count, cities, texts, codes, marks, numbers] = blocks;

const run = async (block: string) =>
  [await db.execute(sql.raw(block))].flat() as unknown as { command: string; rows: Record<string, string>[] }[];
const counts = async () => (await run(count))[0].rows.map((r) => Number(r.how_many));
/** The numbers a clearing step shows before and after, once it is ended with `end`. */
async function clear(block: string, end: "COMMIT" | "ROLLBACK" = "COMMIT") {
  // In one go, because the pool may give the next statement another connection.
  const results = await run(`${block}${end};`);
  expect(results.map((r) => r.command)).toEqual(["BEGIN", "SELECT", expect.stringMatching(/UPDATE|DELETE/), "SELECT", end]);
  return [results[1], results[3]].map((r) => Object.values(r.rows[0]).map(Number));
}
const everything = async () => ({
  users: await db.select().from(s.user).orderBy(s.user.id),
  codes: await db.select().from(s.phoneVerifications).orderBy(s.phoneVerifications.id),
  logs: await db.select().from(s.communicationLogs).orderBy(s.communicationLogs.id),
});

const DAY = new Date("2026-12-20T12:00:00Z");
const person = (id: string, more: Partial<typeof s.user.$inferInsert> = {}) => ({
  id, name: id, email: `${id}@leftover.example`, createdAt: DAY, updatedAt: DAY, ...more,
});
const confirmed = (phoneNumber: string) => ({ phoneNumber, phoneNumberVerified: true, phoneVerifiedAt: DAY });

beforeEach(async () => {
  await db.delete(s.communicationLogs);
  await db.delete(s.user);
});

async function leftovers() {
  await db.insert(s.user).values([
    person("code-time", { city: "Concord", ...confirmed("+19255550101") }),
    person("code-time-2", confirmed("+19255550102")),
    person("mark-only", { phoneNumberVerified: true, phoneVerifiedAt: DAY }),
    person("since", { phoneNumber: "+19255550103", city: "" }),
    person("nothing", { defaultCollege: "Laney College" }),
  ]);
  const code = { phoneNumber: "+19255550101", codeHash: "x", expiresAt: DAY };
  await db.insert(s.phoneVerifications).values([
    { id: "otp1", userId: "code-time", consumedAt: DAY, ...code },
    { id: "otp2", userId: "since", ...code },
  ]);
  const t = await makeTenant(`leftover${Date.now()}`);
  const log = { recipient: "+19255550101", body: "code 123456", tenantId: t.id };
  await db.insert(s.communicationLogs).values([
    { id: "sms1", channel: "sms", provider: "twilio", status: "failed", errorMessage: "To +19255550101", ...log },
    { id: "sms2", channel: "sms", provider: "console", status: "logged", ...log },
    { id: "msg1", channel: "email", provider: "resend", status: "sent", ...log, recipient: "a@b.example" },
  ]);
}

it("has a count and five clearing steps, none of which saves by itself", () => {
  expect(blocks).toHaveLength(6);
  for (const step of blocks.slice(1)) {
    expect(step).toMatch(/^BEGIN;\n/);
    expect(step).not.toMatch(/COMMIT|\bEND\b/);
  }
});

describe("with leftovers", () => {
  beforeEach(leftovers);

  it("counts each and shows nothing personal", async () => {
    expect(await counts()).toEqual([2, 3, 2, 1, 2, 2, 1]);
    expect(JSON.stringify((await run(count))[0].rows)).not.toMatch(/\+1925|Concord|@/);
  });

  it("shows the same counts but changes nothing when it ends with ROLLBACK", async () => {
    const before = await everything();
    for (const [step, shown] of [[cities, [2]], [texts, [2]], [codes, [2]], [marks, [3]], [numbers, [3, 2]]] as const) {
      expect(await clear(step, "ROLLBACK")).toEqual([shown, shown.map(() => 0)]);
      expect(await everything()).toEqual(before);
    }
  });

  it("clears each on its own and changes nothing else", async () => {
    const before = await everything();

    expect(await clear(cities)).toEqual([[2], [0]]);
    const noCity = before.users.map((u) => ({ ...u, city: null }));
    expect(await everything()).toEqual({ ...before, users: noCity });

    expect(await clear(texts)).toEqual([[2], [0]]);
    const logs = before.logs.filter((l) => l.channel === "email");
    expect(await everything()).toEqual({ ...before, users: noCity, logs });

    expect(await clear(codes)).toEqual([[2], [0]]);
    expect(await everything()).toEqual({ users: noCity, logs, codes: [] });

    expect(await clear(marks)).toEqual([[3], [0]]);
    const noMark = noCity.map((u) => ({ ...u, phoneNumberVerified: false, phoneVerifiedAt: null }));
    expect(await everything()).toEqual({ users: noMark, logs, codes: [] });
    expect(await counts()).toEqual([0, 0, 0, 3, 0, 0, 0]);
  });

  it("can remove the numbers of the code time instead, and keeps the others", async () => {
    const before = await everything();
    expect(await clear(numbers)).toEqual([[3, 2], [0, 0]]);
    const users = before.users.map((u) =>
      u.phoneNumberVerified ? { ...u, phoneNumber: null, phoneNumberVerified: false, phoneVerifiedAt: null } : u
    );
    expect(await everything()).toEqual({ ...before, users });
    const [since] = await db.select().from(s.user).where(eq(s.user.id, "since"));
    expect(since.phoneNumber).toBe("+19255550103");
  });
});

it("finds and changes nothing where nothing is left", async () => {
  await db.insert(s.user).values([person("a", { phoneNumber: "+19255550103" }), person("b")]);
  const before = await everything();
  expect(await counts()).toEqual([0, 0, 0, 1, 0, 0, 0]);
  for (const step of [cities, texts, codes, marks]) expect(await clear(step)).toEqual([[0], [0]]);
  expect(await clear(numbers)).toEqual([[0, 0], [0, 0]]);
  expect(await everything()).toEqual(before);
});
