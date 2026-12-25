import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  actAs, authRequest, call, cookieFrom, db, eq, lastLink, makeCycle, makeRole, makeTenant,
  PASSWORD, s, signIn, signUp, testState,
} from "./helpers";
import { auth } from "@/lib/auth";
import { getCurrentUser, getTenantUserRoles } from "@/lib/session";
import { GET as rosterGet } from "@/app/api/tenants/[tenant]/admin/roster/route";
import { GET as messagesGet } from "@/app/api/tenants/[tenant]/admin/messages/route";

const OWNER_PASSWORD = "the-owner-chose-this";
const STRANGER_NEW = "the-stranger-chose-this";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Verify = (a: { hash: string; password: string }) => Promise<boolean>;
let pw: { verify: Verify };
let realVerify: Verify;

beforeAll(async () => {
  pw = (await auth.$context).password as unknown as { verify: Verify };
  realVerify = pw.verify;
  // Stalls the write of a session or password made by a client called "slow".
  await db.$client.query(`
    CREATE FUNCTION stall_session() RETURNS trigger AS $$ BEGIN
      IF NEW.user_agent = 'slow' THEN PERFORM pg_sleep(0.4); END IF; RETURN NEW;
    END $$ LANGUAGE plpgsql;
    CREATE TRIGGER stall AFTER INSERT ON session FOR EACH ROW EXECUTE FUNCTION stall_session();
    CREATE FUNCTION stall_account() RETURNS trigger AS $$ BEGIN
      IF EXISTS (SELECT 1 FROM "user" WHERE id = NEW.user_id AND name = 'slow')
        THEN PERFORM pg_sleep(0.4); END IF; RETURN NEW;
    END $$ LANGUAGE plpgsql;
    CREATE TRIGGER stall BEFORE INSERT ON account FOR EACH ROW EXECUTE FUNCTION stall_account();`);
});
afterEach(() => {
  pw.verify = realVerify;
  vi.restoreAllMocks();
});

/** Holds the next password check after it has really passed. */
function holdAfterPasswordCheck() {
  let release!: () => void;
  let reached!: () => void;
  const go = new Promise<void>((r) => (release = r));
  const held = new Promise<void>((r) => (reached = r));
  pw.verify = async (a) => {
    pw.verify = realVerify;
    const ok = await realVerify(a);
    reached();
    await go;
    return ok;
  };
  return { release, held };
}

let n = 0;
/** A stranger signs up with an address that has a pending admin invite. */
async function squat() {
  const slug = `race-${++n}`;
  const tenant = await makeTenant(slug);
  const cycle = await makeCycle(tenant.id);
  const email = `admin${n}@school.edu`;
  await makeRole(cycle, email, "admin");
  const stranger = await signUp(email);
  return { slug, tenant, email, stranger };
}
type Ctx = Awaited<ReturnType<typeof squat>>;

/** Prepares the owner's link, then returns the step that proves the address. */
const paths: Record<string, (c: { email: string }) => Promise<() => Promise<Response>>> = {
  "verification link": async (c) => {
    const link = lastLink(c.email);
    return () => authRequest(link);
  },
  "magic link": async (c) => {
    await authRequest("/sign-in/magic-link", { body: { email: c.email, callbackURL: "/" } });
    const link = lastLink(c.email);
    return () => authRequest(link);
  },
  "password reset": async (c) => {
    await authRequest("/request-password-reset", { body: { email: c.email, redirectTo: "/reset-password" } });
    const token = new URL(lastLink(c.email)).pathname.split("/").pop();
    return () => authRequest("/reset-password", { body: { token, newPassword: OWNER_PASSWORD } });
  },
};

async function access(c: Ctx, cookie: string) {
  actAs({ cookie });
  const me = await getCurrentUser();
  const roles = me ? await getTenantUserRoles(me, c.tenant.id) : null;
  return {
    user: me?.id ?? null,
    isAdmin: roles?.isAdmin ?? false,
    roster: (await call(rosterGet, { cookie }, { tenant: c.slug })).status,
    messages: (await call(messagesGet, { cookie }, { tenant: c.slug })).status,
  };
}
const NOTHING = { user: null, isAdmin: false, roster: 401, messages: 401 };

/** The owner's own way in still works, and is the only session left. */
async function expectOwnerIn(c: Ctx, res: Response, path: string) {
  const cookie =
    path === "password reset" ? (await signIn(c.email, OWNER_PASSWORD)).cookie : cookieFrom(res);
  expect(await access(c, cookie)).toMatchObject({ isAdmin: true, roster: 200, messages: 200 });
  expect(await db.select().from(s.session).where(eq(s.session.userId, c.stranger.id))).toHaveLength(1);
}

describe.each(Object.entries(paths))("owner uses a %s", (path, prepare) => {
  it("ends sessions the stranger already had", async () => {
    const c = await squat();
    const earlier = await signIn(c.email);
    const res = await (await prepare(c))();
    expect(await access(c, earlier.cookie)).toEqual(NOTHING);
    expect(await access(c, c.stranger.cookie)).toEqual(NOTHING);
    await expectOwnerIn(c, res, path);
  });

  it("refuses a sign-in that passed its password check before", async () => {
    const c = await squat();
    const prove = await prepare(c);
    const hold = holdAfterPasswordCheck();
    const pending = signIn(c.email);
    await hold.held;
    const res = await prove();
    hold.release();
    const late = await pending;
    expect(await access(c, late.cookie)).toEqual(NOTHING);
    expect(late.status).toBe(401);
    await expectOwnerIn(c, res, path);
  });

  it("ends a session that was being written at that moment", async () => {
    const c = await squat();
    const prove = await prepare(c);
    const pending = authRequest("/sign-in/email", {
      body: { email: c.email, password: PASSWORD }, headers: { "user-agent": "slow" },
    });
    await sleep(200); // past the password check, inside the insert
    const res = await prove();
    const cookie = cookieFrom(await pending);
    expect(cookie).not.toBe("");
    expect(await access(c, cookie)).toEqual(NOTHING);
    await expectOwnerIn(c, res, path);
  });

  it.each([true, false])(
    "refuses a password change in progress (revokeOtherSessions: %s)",
    async (revokeOtherSessions) => {
      const c = await squat();
      const prove = await prepare(c);
      const hold = holdAfterPasswordCheck();
      const pending = authRequest("/change-password", {
        cookie: c.stranger.cookie,
        body: { currentPassword: PASSWORD, newPassword: STRANGER_NEW, revokeOtherSessions },
      });
      await hold.held;
      const res = await prove();
      hold.release();
      const late = await pending;
      expect((await signIn(c.email, STRANGER_NEW)).status).toBe(401);
      expect(await access(c, cookieFrom(late))).toEqual(NOTHING);
      expect(late.status).toBe(401);
      await expectOwnerIn(c, res, path);
    }
  );

  it("gives nothing to a request whose session was read just before", async () => {
    const c = await squat();
    const prove = await prepare(c);
    const real = auth.api.getSession;
    vi.spyOn(auth.api, "getSession").mockImplementationOnce((async (a: never) => {
      const session = await real(a);
      await prove();
      return session;
    }) as never);
    actAs(c.stranger);
    expect(await getCurrentUser()).toBeNull();
  });

  it("never lets a client that keeps signing in through", async () => {
    let admin = 0;
    for (let i = 0; i < 20; i++) {
      const c = await squat();
      const prove = await prepare(c);
      const cookies: string[] = [];
      let stop = false;
      const client = async () => {
        while (!stop) {
          const r = await signIn(c.email);
          if (r.status === 200) cookies.push(r.cookie);
          await sleep(20);
        }
      };
      const clients = [client(), client()];
      await sleep(Math.random() * 150);
      await prove();
      stop = true;
      await Promise.all(clients);
      let got = false;
      for (const k of cookies) if ((await access(c, k)).user) got = true;
      if (got) admin++;
    }
    console.info(`${path}: stranger kept a session in ${admin} of 20 rounds`);
    expect(admin).toBe(0);
  }, 60_000);
});

describe("a signup in progress", () => {
  it("does not end up on an address its owner proves meanwhile", async () => {
    const slug = `race-${++n}`;
    const tenant = await makeTenant(slug);
    const email = `admin${n}@school.edu`;
    await makeRole(await makeCycle(tenant.id), email, "admin");
    const open = await paths["magic link"]({ email });

    const pending = authRequest("/sign-up/email", { body: { email, password: PASSWORD, name: "slow" } });
    await sleep(200); // after the user row, before the password row
    await open();
    const strangerCookie = cookieFrom(await pending);
    const look = async (cookie: string) => {
      actAs({ cookie });
      const me = await getCurrentUser();
      return me ? (await getTenantUserRoles(me, tenant.id)).isAdmin : false;
    };
    expect(await look(strangerCookie)).toBe(false);

    // Whatever happened to that link, the next one lets the owner in and the stranger out.
    const owner = cookieFrom(await (await paths["magic link"]({ email }))());
    expect(await look(owner)).toBe(true);
    actAs({ cookie: strangerCookie });
    expect(await getCurrentUser()).toBeNull();
    expect((await signIn(email)).status).toBe(401);
  });

  it("leaves nothing behind if it fails partway", async () => {
    const email = `half${++n}@school.edu`;
    await db.$client.query(`
      CREATE FUNCTION reject_session() RETURNS trigger AS $$ BEGIN
        IF NEW.user_agent = 'reject' THEN RAISE EXCEPTION 'simulated failure'; END IF; RETURN NEW;
      END $$ LANGUAGE plpgsql;
      CREATE TRIGGER reject BEFORE INSERT ON session FOR EACH ROW EXECUTE FUNCTION reject_session();`);
    const res = await authRequest("/sign-up/email", {
      body: { email, password: PASSWORD, name: "Kai" }, headers: { "user-agent": "reject" },
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await db.select().from(s.user).where(eq(s.user.email, email))).toEqual([]);
    expect(testState.outbox).toEqual([]);
    expect((await signUp(email)).cookie).not.toBe("");
  });
});

describe("ordinary use", () => {
  let email: string;
  let me: Awaited<ReturnType<typeof signUp>>;
  beforeEach(async () => {
    email = `person${++n}@student.edu`;
    me = await signUp(email);
  });
  const userId = async (cookie: string) => {
    actAs({ cookie });
    return (await getCurrentUser())?.id ?? null;
  };

  it("an unverified applicant can sign in on two devices", async () => {
    const a = await signIn(email);
    const b = await signIn(email);
    for (const x of [me, a, b]) expect(await userId(x.cookie)).toBe(me.id);
    expect((await signIn(email, "not-the-password")).status).toBe(401);
  });

  it("changing a password keeps the new one working and can end other sessions", async () => {
    const other = await signIn(email);
    const res = await authRequest("/change-password", {
      cookie: me.cookie,
      body: { currentPassword: PASSWORD, newPassword: OWNER_PASSWORD, revokeOtherSessions: true },
    });
    expect(res.status).toBe(200);
    expect(await userId(cookieFrom(res))).toBe(me.id);
    expect(await userId(other.cookie)).toBeNull();
    expect((await signIn(email)).status).toBe(401);
    expect((await signIn(email, OWNER_PASSWORD)).status).toBe(200);
  });

  it("a magic link creates an account for a new address and signs a verified one in again", async () => {
    const fresh = `fresh${n}@student.edu`;
    for (let i = 0; i < 2; i++) {
      const res = await (await paths["magic link"]({ email: fresh }))();
      actAs({ cookie: cookieFrom(res) });
      expect(await getCurrentUser()).toMatchObject({ email: fresh, emailVerified: true });
    }
  });

  it("more people than database connections can sign up and sign in at once", async () => {
    const many = Array.from({ length: 15 }, (_, i) => `crowd${n}-${i}@student.edu`);
    const joined = await Promise.all(many.map((e) => signUp(e)));
    expect(joined.every((u) => u.cookie)).toBe(true);
    const back = await Promise.all(many.map((e) => signIn(e)));
    expect(back.map((r) => r.status)).toEqual(many.map(() => 200));
  }, 20_000);
});
