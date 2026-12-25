import { spawnSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, eq, makeCycle, makeTenant, s, signIn, signUp } from "./helpers";
import { isLocalDatabase } from "@/db/local-only";
import { getCycleApplicationWindowStatus } from "@/lib/domain/cycle";

// The commands read .env.local from the folder they run in, so run them in an empty one.
const empty = fs.mkdtempSync(path.join(os.tmpdir(), "dvpc-seed-"));
afterAll(() => fs.rmSync(empty, { recursive: true, force: true }));

/** Runs the script behind a package.json command, as an organizer would. */
function command(name: "db:seed" | "db:admin" | "db:seed:demo", args: string[] = [], env: Record<string, string> = {}) {
  const [, file] = JSON.parse(fs.readFileSync("package.json", "utf8")).scripts[name].split(" ");
  const res = spawnSync(path.resolve("node_modules/.bin/tsx"), [path.resolve(file), ...args], {
    cwd: empty,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH!,
      TSX_TSCONFIG_PATH: path.resolve("tsconfig.json"),
      DATABASE_URL: process.env.DATABASE_URL!,
      ...env,
    } as unknown as NodeJS.ProcessEnv,
  });
  return { ok: res.status === 0, output: res.stdout + res.stderr };
}
const cycles = () =>
  db.select().from(s.cycles).where(eq(s.cycles.tenantId, "tenant_4cd")).orderBy(s.cycles.year);
const superAdmins = async () =>
  (await db.select({ email: s.user.email }).from(s.user).where(eq(s.user.isSuperAdmin, true))).map((u) => u.email);

beforeEach(async () => {
  await db.execute(sql`TRUNCATE tenants, "user" CASCADE`);
});

describe("pnpm db:seed", () => {
  it("adds the 2027 cycle closed, and gives nobody access", async () => {
    // The address the seed used to fall back to.
    const old = await signUp("rbuckley@dvc.edu");
    await db.update(s.user).set({ emailVerified: true }).where(eq(s.user.id, old.id));
    const res = command("db:seed");
    expect(res.ok, res.output).toBe(true);
    expect(res.output).not.toContain("Seed complete");
    expect(res.output).toMatch(/nobody admin access.*pnpm db:admin/);
    expect(await superAdmins()).toEqual([]);

    const all = await cycles();
    expect(all.map((c) => [c.year, c.isActive])).toEqual([[2024, false], [2025, false], [2026, false], [2027, true]]);
    for (const day of ["2026-12-25", "2027-10-01"]) {
      expect(getCycleApplicationWindowStatus(all[3], null, new Date(day)).isOpen).toBe(false);
    }
  });

  it.each([
    { phase: "open" as const, deadlineAt: new Date("2027-10-10T00:00:00Z") },
    { phase: "completed" as const, opensAt: null, isActive: false },
  ])("run again, leaves a cycle someone changed alone: %o", async (change) => {
    command("db:seed");
    await db.update(s.cycles).set({ ...change, title: "Ours" }).where(eq(s.cycles.id, "cycle_4cd_2027"));
    const before = await cycles();
    expect(command("db:seed").ok).toBe(true);
    expect(await cycles()).toEqual(before);
  });

  it("never adds a second 2027 or a second active cycle", async () => {
    const t = await makeTenant("4cd");
    await makeCycle(t.id, { year: 2027, slug: "fall-2027", isActive: false });
    await makeCycle(t.id, { year: 2028, slug: "2028" });
    expect(command("db:seed").ok).toBe(true);
    expect((await cycles()).map((c) => [c.year, c.isActive])).toEqual(
      [[2024, false], [2025, false], [2026, false], [2027, false], [2028, true]]
    );
  });

  it("stops with an error when it is not told which database to use", () => {
    const res = command("db:seed", [], { DATABASE_URL: "" });
    expect(res.ok).toBe(false);
    expect(res.output).toContain("DATABASE_URL is not set");
  });
});

describe("pnpm db:admin", () => {
  it("gives access to a verified account, and only then", async () => {
    const email = "organizer@school.edu";
    const refused = async (args: string[], why: RegExp, env = {}) => {
      const res = command("db:admin", args, env);
      expect(res.ok).toBe(false);
      expect(res.output).toMatch(why);
      expect(res.output).toContain("No admin access was given");
      expect(res.output).not.toMatch(/complete|is now/i);
      expect(await superAdmins()).toEqual([]);
    };
    await refused([email], /pnpm db:seed/);
    command("db:seed");
    await refused([], /Give one email address/);
    // A setting is not enough: it could be left over and name someone else.
    await refused([], /Give one email address/, { SEED_ADMIN_EMAIL: email });
    await refused(["organizer"], /Give one email address/);
    await refused([email], /has no account/);
    const u = await signUp(email);
    await refused([email], /has not verified/);

    await db.update(s.user).set({ emailVerified: true }).where(eq(s.user.id, u.id));
    const res = command("db:admin", ["Organizer@School.edu"]);
    expect(res.ok, res.output).toBe(true);
    expect(res.output).toContain("is now a super-admin and a 4CD admin");
    expect(await superAdmins()).toEqual([email]);
    expect(await db.select().from(s.tenantMemberships)).toMatchObject([{ tenantId: "tenant_4cd", userId: u.id }]);
  });
});

describe("pnpm db:seed:demo", () => {
  const url = process.env.DATABASE_URL!;
  const people = () => db.select().from(s.user);

  it("adds invented people on this computer, with a new password shown once", async () => {
    command("db:seed");
    const res = command("db:seed:demo");
    expect(res.ok, res.output).toBe(true);
    const password = res.output.match(/shown only now: (\S{16})/)?.[1];
    expect((await signIn("admin@example.com", password)).status).toBe(200);
    for (const u of await people()) {
      expect(u.name).toMatch(/^Demo /);
      expect(u.email).toMatch(/@example\.com$/);
    }
    for (const m of await db.select().from(s.applicationMembers)) {
      expect(m.fullName).toMatch(/^Demo /);
      expect(m.email).toMatch(/@example\.com$/);
    }

    // A second run changes it, and a chosen one is used but not shown.
    const chosen = "chosen-for-this-test";
    const again = command("db:seed:demo", [], { DEMO_PASSWORD: chosen });
    expect(again.ok, again.output).toBe(true);
    expect(again.output).not.toContain(chosen);
    expect((await signIn("admin@example.com", chosen)).status).toBe(200);
    expect((await signIn("admin@example.com", password)).status).toBe(401);
  });

  it("writes nothing when the address is not one of this computer's names", async () => {
    command("db:seed");
    // This address reaches the same test database, so only the check keeps it unchanged.
    const other = url.replace("127.0.0.1", "0.0.0.0").replace("postgres@", "postgres:PASSWORD@");
    expect(other).not.toBe(url);
    const res = command("db:seed:demo", [], { DATABASE_URL: other });
    expect(res.ok).toBe(false);
    expect(res.output).toContain("Nothing was written");
    for (const part of ["0.0.0.0", "PASSWORD", new URL(url).pathname.slice(1)]) {
      expect(res.output).not.toContain(part);
    }
    expect(await people()).toEqual([]);
  });

  it.each([
    ["postgresql://localhost:5432/db", true],
    ["postgresql://u:p@127.0.0.1/db", true],
    ["postgresql://u:p@[::1]:5432/db", true],
    ["postgresql://u:p@db.example.com/db?host=localhost", true],
    ["postgresql://u:p@localhost/db?host=db.example.com", false],
    ["postgresql://u:p@localhost/db?host=%64b.example.com", false],
    ["postgresql://u:p@db.example.com/localhost", false],
    ["postgresql://localhost:p@db.example.com/db", false],
    ["postgresql://u:p@localhost.example.com/db", false],
    ["postgresql://u:p@localhost,db.example.com/db", false],
    ["postgresql://u:p@localhost:5432,db.example.com:5432/db", false],
    ["postgresql://u:p@localhost/db?host=localhost,db.example.com", false],
    ["postgresql:///db?host=/var/run/postgresql", false],
    ["socket:/var/run/postgresql?db=db", false],
    ["/var/run/postgresql db", false],
    ["postgresql://u:p@:5432:x/db", false],
    ["http://[", false],
  ])("%s is on this computer: %s", (connectionString, local) => {
    expect(isLocalDatabase({ connectionString })).toBe(local);
  });

  it("an address without a host counts as the one the driver would use", () => {
    for (const connectionString of ["", "postgresql:///db"]) {
      vi.stubEnv("PGHOST", "");
      expect(isLocalDatabase({ connectionString })).toBe(true);
      vi.stubEnv("PGHOST", "db.example.com");
      expect(isLocalDatabase({ connectionString })).toBe(false);
    }
    vi.unstubAllEnvs();
  });
});
