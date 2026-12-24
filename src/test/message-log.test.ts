import fs from "fs";
import path from "path";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import {
  authRequest, call, db, eq, lastLink, makeCycle, makeRole, makeTenant, s, signUp,
  testState, verifiedUser,
} from "./helpers";
import { GET as messages } from "@/app/api/tenants/[tenant]/admin/messages/route";
import { POST as inviteToRoster } from "@/app/api/tenants/[tenant]/admin/roster/route";
import { POST as finalists } from "@/app/api/tenants/[tenant]/admin/finalists/route";
import { makeApp } from "./helpers";

const VICTIM = "platform-owner@school.edu";
let admin: Awaited<ReturnType<typeof verifiedUser>>;
let cycle: Awaited<ReturnType<typeof makeCycle>>;

beforeAll(async () => {
  const tenant = await makeTenant("school-a");
  cycle = await makeCycle(tenant.id);
  admin = await verifiedUser("admin-a@school.edu");
  await makeRole(cycle, admin.email, "admin");
  await signUp(VICTIM);
});

/** The secret part of an emailed link: the reset path token or the token parameter. */
function tokenOf(link: string) {
  const u = new URL(link);
  return u.searchParams.get("token") ?? u.pathname.split("/").pop()!;
}

const triggers: Record<string, () => Promise<unknown>> = {
  "password reset": () =>
    authRequest("/request-password-reset", {
      body: { email: VICTIM, redirectTo: "/reset-password?tenant=school-a" },
    }),
  "sign-in link": () =>
    authRequest("/sign-in/magic-link", {
      body: { email: VICTIM, callbackURL: "/school-a/dashboard" },
    }),
  "verification link": () =>
    authRequest("/send-verification-email", {
      body: { email: VICTIM, callbackURL: "/school-a/dashboard" },
      headers: { referer: "https://www.4cdpitch.com/school-a/dashboard" },
    }),
};

describe("finding 2: auth links never reach the admin message log", () => {
  for (const [name, trigger] of Object.entries(triggers)) {
    for (const mode of ["ok", "error", "throw", "not configured"] as const) {
      it(`${name}, email provider ${mode}`, async () => {
        await db.delete(s.communicationLogs);
        let token = "";
        if (mode === "not configured") {
          const key = process.env.RESEND_API_KEY;
          delete process.env.RESEND_API_KEY;
          const printed: string[] = [];
          const log = console.log;
          console.log = (m: string) => void printed.push(m);
          try {
            await trigger();
          } finally {
            console.log = log;
            process.env.RESEND_API_KEY = key;
          }
          token = tokenOf(printed.join("\n").match(/https?:\/\/\S+/)![0]);
        } else {
          testState.emailMode = mode;
          await trigger();
          token = tokenOf(lastLink(VICTIM));
        }
        expect(token.length).toBeGreaterThan(20);

        const rows = await db.select().from(s.communicationLogs);
        expect(rows).toHaveLength(1);
        expect(rows[0].tenantId).toBeNull();
        expect(JSON.stringify(rows)).not.toContain(token);

        const res = await call(messages, admin, { tenant: "school-a" });
        expect(res.status).toBe(200);
        expect(res.json.logs).toEqual([]);
      });
    }
  }
});

describe("finding 2: other log rows", () => {
  it("logs an invite under the inviting school without its link", async () => {
    await db.delete(s.communicationLogs);
    for (const mode of ["ok", "error", "throw"] as const) {
      testState.emailMode = mode;
      const invited = await call(inviteToRoster, admin, { tenant: "school-a" }, {
        body: { email: `new-${mode}@school.edu`, role: "judge" },
      });
      const token = invited.json.member.inviteToken as string;
      const rows = await db.select().from(s.communicationLogs)
        .where(eq(s.communicationLogs.recipient, `new-${mode}@school.edu`));
      expect(rows).toHaveLength(1);
      expect(rows[0].tenantId).toBe("tenant_school-a");
      expect(JSON.stringify(rows)).not.toContain(token);
    }
  });

  it("keeps ordinary messages readable, including the dashboard link", async () => {
    await db.delete(s.communicationLogs);
    const app = await makeApp(cycle, admin.id, { status: "under_review" });
    await call(finalists, admin, { tenant: "school-a" }, {
      body: { action: "set_status", applicationId: app.id, status: "alternate" },
    });
    const res = await call(messages, admin, { tenant: "school-a" });
    expect(res.json.logs[0].body).toContain("standby alternate");
    expect(res.json.logs[0].body).toContain("https://www.4cdpitch.com/school-a/dashboard");
  });
});

const LEGACY = [
  "https://www.4cdpitch.com/api/auth/reset-password/SECRETRESET?callbackURL=%2Freset-password%3Ftenant%3Dschool-a",
  "http://localhost:3000/api/auth/magic-link/verify?token=SECRETMAGIC&callbackURL=%2F",
  "https://www.4cdpitch.com/api/auth/verify-email?token=SECRETVERIFY&callbackURL=%2F",
  "https://www.4cdpitch.com/invite/SECRETINVITE",
  "www.4cdpitch.com/invite/SECRETBARE",
];
const legacyRows = LEGACY.map((link, i) => ({
  id: `legacy_${i}`,
  tenantId: "tenant_school-a",
  channel: "email" as const,
  provider: "resend",
  recipient: VICTIM,
  subject: i === 0 ? "Reset your password — Pitch Competition Portal" : "Subject",
  body: `Hi,\n\nClick the link below:\n\n${link}\n\nThanks.`,
  status: "failed" as const,
  errorMessage: `could not send ${link}`,
}));

describe("finding 2: rows stored before the fix", () => {
  it("are returned to admins without usable links", async () => {
    await db.delete(s.communicationLogs);
    await db.insert(s.communicationLogs).values(legacyRows);
    const res = await call(messages, admin, { tenant: "school-a" });
    expect(res.json.logs).toHaveLength(LEGACY.length);
    expect(res.text).not.toContain("SECRET");
  });

  it("are purged by the migration, which leaves ordinary messages alone", async () => {
    await db.delete(s.communicationLogs);
    await db.insert(s.communicationLogs).values([
      ...legacyRows,
      {
        ...legacyRows[0], id: "ordinary", subject: "You are a finalist", errorMessage: null,
        body: "Log in: https://www.4cdpitch.com/school-a/dashboard",
      },
    ]);
    const file = fs.readdirSync("drizzle").find((f) => f.startsWith("0001_"))!;
    for (const stmt of fs
      .readFileSync(path.join("drizzle", file), "utf8")
      .split("--> statement-breakpoint")) {
      await db.execute(sql.raw(stmt));
    }
    const rows = await db.select().from(s.communicationLogs);
    expect(rows).toHaveLength(LEGACY.length + 1);
    expect(JSON.stringify(rows)).not.toContain("SECRET");
    expect(rows.find((r) => r.id === "legacy_0")?.tenantId).toBeNull();
    const ordinary = rows.find((r) => r.id === "ordinary")!;
    expect(ordinary.body).toContain("/school-a/dashboard");
    expect(ordinary.tenantId).toBe("tenant_school-a");
  });
});
