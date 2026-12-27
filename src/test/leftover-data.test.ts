import { beforeEach, describe, expect, it } from "vitest";
import { db, eq, makeTenant, s } from "./helpers";
import { run } from "./owner-tool";

/* The commands of "Leftover data from earlier versions" in RUNBOOK.md, section 7. */
const read = (out: string) => out.split("\n").filter((l) => /^ +\d+ {2}/.test(l)).slice(0, 7).map((l) => parseInt(l));
/** Cities, marks, numbers with the mark, numbers without it, codes, texts, and texts sent by Twilio. */
const counts = async () => read((await run(["leftovers"])).out);
const CITIES = "cities", TEXTS = "texts", CODES = "codes", MARKS = "marks", NUMBERS = "numbers";
/** Clears one of them and gives the number of rows that were shown before. */
async function clear(what: string, answer = what) {
  const { out } = await run(["leftovers", what], { answer });
  expect(out).toMatch(answer === what ? /Done and saved\.|There is nothing to change/ : /That is not the answer\. Nothing was changed\.$/);
  return Number(out.match(/Will be (?:DELETED|changed):\n +(\d+)/)?.[1] ?? 0);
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

describe("with leftovers", () => {
  beforeEach(leftovers);

  it("counts each and shows nothing personal", async () => {
    expect(await counts()).toEqual([2, 3, 2, 1, 2, 2, 1]);
    expect((await run(["leftovers"])).out).not.toMatch(/\+1925|Concord|@/);
  });

  it("shows the same counts but changes nothing without the right answer", async () => {
    const before = await everything();
    for (const [step, shown] of [[CITIES, 2], [TEXTS, 2], [CODES, 2], [MARKS, 3], [NUMBERS, 3]] as const) {
      expect(await clear(step, "yes")).toBe(shown);
      expect(await everything()).toEqual(before);
    }
  });

  it("clears each on its own and changes nothing else", async () => {
    const before = await everything();

    expect(await clear(CITIES)).toBe(2);
    const noCity = before.users.map((u) => ({ ...u, city: null }));
    expect(await everything()).toEqual({ ...before, users: noCity });

    expect(await clear(TEXTS)).toBe(2);
    const logs = before.logs.filter((l) => l.channel === "email");
    expect(await everything()).toEqual({ ...before, users: noCity, logs });

    expect(await clear(CODES)).toBe(2);
    expect(await everything()).toEqual({ users: noCity, logs, codes: [] });

    expect(await clear(MARKS)).toBe(3);
    const noMark = noCity.map((u) => ({ ...u, phoneNumberVerified: false, phoneVerifiedAt: null }));
    expect(await everything()).toEqual({ users: noMark, logs, codes: [] });
    expect(await counts()).toEqual([0, 0, 0, 3, 0, 0, 0]);
  });

  it("can remove the numbers of the code time instead, and keeps the others", async () => {
    const before = await everything();
    expect(await clear(NUMBERS)).toBe(3);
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
  for (const what of [CITIES, TEXTS, CODES, MARKS, NUMBERS]) expect(await clear(what)).toBe(0);
  expect(await everything()).toEqual(before);
});
