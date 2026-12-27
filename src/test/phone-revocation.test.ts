import { beforeAll, describe, expect, it, vi } from "vitest";
import { POST as sendOtp } from "@/app/api/phone/send-otp/route";
import { POST as verifyOtp } from "@/app/api/phone/verify-otp/route";
import {
  call, cookieFrom, db, eq, hold, ownerPaths, s, signUp,
} from "./helpers";

// Codes are turned off in the app. This keeps their code tested.
vi.mock("@/lib/phone-codes", () => ({ PHONE_CODES_ON: true }));

const PHONE = "+19255550188";
const SLOW_PHONE = "+19255550199";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 0;

beforeAll(async () => {
  // Holds the account row for a while when this one number is saved.
  await db.$client.query(`
    CREATE FUNCTION stall_phone() RETURNS trigger AS $$ BEGIN
      IF NEW.phone_number = '${SLOW_PHONE}' AND OLD.phone_number IS DISTINCT FROM NEW.phone_number
        THEN PERFORM pg_sleep(0.5); END IF; RETURN NEW;
    END $$ LANGUAGE plpgsql;
    CREATE TRIGGER stall_phone BEFORE UPDATE ON "user" FOR EACH ROW EXECUTE FUNCTION stall_phone();`);
});

type User = Awaited<ReturnType<typeof signUp>>;
const none = {} as Record<string, never>;
const send = (u: User, phoneNumber = PHONE) =>
  call(sendOtp as never, u, none, { body: { phoneNumber } });
const verify = (u: User, code: string, phoneNumber = PHONE) =>
  call(verifyOtp as never, u, none, { body: { phoneNumber, code } });
async function addPhone(u: User) {
  const { json } = await send(u);
  expect((await verify(u, json.devCode)).status).toBe(200);
}

async function phoneOf(u: User) {
  const [row] = await db.select().from(s.user).where(eq(s.user.id, u.id));
  const codes = await db.select().from(s.phoneVerifications).where(eq(s.phoneVerifications.userId, u.id));
  return {
    emailVerified: row.emailVerified, number: row.phoneNumber,
    verified: row.phoneNumberVerified, at: row.phoneVerifiedAt, codes: codes.length,
  };
}
const texts = async () =>
  (await db.select().from(s.communicationLogs).where(eq(s.communicationLogs.channel, "sms"))).length;
const CLEARED = { emailVerified: true, number: null, verified: false, at: null, codes: 0 };

describe.each(Object.entries(ownerPaths))("the real owner uses a %s", (_name, prepare) => {
  const stranger = () => signUp(`phone${++n}@school.edu`);

  it("clears a number the earlier account holder verified", async () => {
    const u = await stranger();
    await addPhone(u);
    await (await prepare(u.email))();
    expect(await phoneOf(u)).toEqual(CLEARED);
  });

  it("clears a pending code", async () => {
    const u = await stranger();
    expect((await send(u)).status).toBe(200);
    await (await prepare(u.email))();
    expect(await phoneOf(u)).toEqual(CLEARED);
  });

  it("refuses a phone verification that was already under way", async () => {
    const u = await stranger();
    const { json } = await send(u);
    const prove = await prepare(u.email);
    const held = await hold(verifyOtp as never, u, none, { body: { phoneNumber: PHONE, code: json.devCode } });
    await prove();
    const res = await held.finish();
    expect(await phoneOf(u)).toEqual(CLEARED);
    expect(res.status).toBe(401);
  });

  it("clears a number that was being saved at that moment", async () => {
    const u = await stranger();
    const { json } = await send(u, SLOW_PHONE);
    const prove = await prepare(u.email);
    const pending = verify(u, json.devCode, SLOW_PHONE);
    await sleep(200); // inside the save
    await prove();
    expect((await pending).status).toBe(200);
    expect(await phoneOf(u)).toEqual(CLEARED);
  });

  it("leaves no code behind from a request already under way", async () => {
    const u = await stranger();
    const before = await texts();
    const prove = await prepare(u.email);
    const held = await hold(sendOtp as never, u, none, { body: { phoneNumber: PHONE } });
    await prove();
    const res = await held.finish();
    expect(await phoneOf(u)).toEqual(CLEARED);
    expect(res.status).toBe(401);
    expect(await texts()).toBe(before);
  });
});

describe("an owner of their own account", () => {
  it("keeps their number when they verify from the browser they signed up in", async () => {
    const u = await signUp(`phone${++n}@school.edu`);
    await addPhone(u);
    await (await ownerPaths["verification link"](u.email))(u.cookie);
    expect(await phoneOf(u)).toMatchObject({ emailVerified: true, number: PHONE, verified: true });
  });

  it.each(["magic link", "password reset"])("keeps it when already verified and using a %s", async (path) => {
    const u = await signUp(`phone${++n}@school.edu`);
    await (await ownerPaths["verification link"](u.email))(u.cookie);
    await addPhone(u);
    await send(u, SLOW_PHONE);
    const before = await phoneOf(u);
    const res = await (await ownerPaths[path](u.email))();
    expect(res.status).toBeLessThan(400);
    expect(await phoneOf(u)).toEqual(before);
    expect(before).toMatchObject({ number: PHONE, verified: true });
  });

  it("can add their own number after taking the account back", async () => {
    const u = await signUp(`phone${++n}@school.edu`);
    await addPhone(u);
    const res = await (await ownerPaths["magic link"](u.email))();
    const owner = { ...u, cookie: cookieFrom(res) };
    await addPhone(owner);
    expect(await phoneOf(u)).toMatchObject({ number: PHONE, verified: true });
  });

  it("still gets only a limited number of guesses, even all at once", async () => {
    const u = await signUp(`phone${++n}@school.edu`);
    const { json } = await send(u);
    const wrong = json.devCode === "000000" ? "111111" : "000000";
    const tries = await Promise.all(Array.from({ length: 8 }, () => verify(u, wrong)));
    expect(tries.every((r) => r.status === 400 || r.status === 429)).toBe(true);
    expect((await verify(u, json.devCode)).status).toBe(429);
    expect((await phoneOf(u)).number).toBeNull();
  });
});
