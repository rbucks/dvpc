import { beforeEach, expect, it } from "vitest";
import { PATCH } from "@/app/api/tenants/[tenant]/admin/settings/route";
import { call, db, eq, makeCycle, makeRole, makeTenant, s, verifiedUser } from "./helpers";

type User = Awaited<ReturnType<typeof verifiedUser>>;
let n = 0;
let slug: string;
let domain: string;
let organizers: Record<string, User>;

beforeEach(async () => {
  slug = `domain${++n}`;
  domain = `pitch${n}.school.edu`;
  const tenant = await makeTenant(slug, { customDomain: domain });
  const cycle = await makeCycle(tenant.id);
  const cycleAdmin = await verifiedUser(`cycle-admin${n}@school.edu`);
  await makeRole(cycle, cycleAdmin.email, "admin", { userId: cycleAdmin.id });
  const schoolAdmin = await verifiedUser(`school-admin${n}@school.edu`);
  await db.insert(s.tenantMemberships).values({
    id: `tm${n}`, tenantId: tenant.id, userId: schoolAdmin.id, role: "tenant_admin",
  });
  organizers = { cycleAdmin, schoolAdmin };
});

const save = (user: User, body: unknown) =>
  call(PATCH, user, { tenant: slug }, { method: "PATCH", body });
const stored = async () =>
  (await db.select().from(s.tenants).where(eq(s.tenants.slug, slug)))[0];

it.each(["cycleAdmin", "schoolAdmin"])("a %s cannot set, change or clear the domain", async (who) => {
  for (const customDomain of [`other${n}.example.com`, "", null]) {
    const res = await save(organizers[who], { customDomain, requirePhoneVerification: true });
    expect(await stored()).toMatchObject({ customDomain: domain, requirePhoneVerification: false });
    expect(res.status).toBe(403);
    expect(res.json.error).toMatch(/super-admin/);
  }
  await db.update(s.tenants).set({ customDomain: null }).where(eq(s.tenants.slug, slug));
  expect((await save(organizers[who], { customDomain: `other${n}.example.com` })).status).toBe(403);
  expect((await stored()).customDomain).toBeNull();
});

it.each(["cycleAdmin", "schoolAdmin"])("a %s still saves everything else", async (who) => {
  for (const same of [domain, ` ${domain.toUpperCase()} `, undefined]) {
    const res = await save(organizers[who], {
      customDomain: same, requirePhoneVerification: true, theme: { primary: "#123456" },
    });
    expect(res.status).toBe(200);
    expect(res.json.tenant.customDomain).toBe(domain);
  }
  expect(await stored()).toMatchObject({
    customDomain: domain, requirePhoneVerification: true, theme: { primary: "#123456" },
  });
  await db.update(s.tenants).set({ customDomain: null }).where(eq(s.tenants.slug, slug));
  expect((await save(organizers[who], { customDomain: null })).status).toBe(200);
});

it("leaves an existing domain exactly as stored when it is sent back", async () => {
  await db.update(s.tenants).set({ customDomain: `Mixed${n}.School.edu` }).where(eq(s.tenants.slug, slug));
  expect((await save(organizers.schoolAdmin, { customDomain: `Mixed${n}.School.edu` })).status).toBe(200);
  expect((await stored()).customDomain).toBe(`Mixed${n}.School.edu`);
});

it("a super-admin can change and clear it", async () => {
  const boss = await verifiedUser(`super${n}@platform.edu`);
  await db.update(s.user).set({ isSuperAdmin: true }).where(eq(s.user.id, boss.id));
  expect((await save(boss, { customDomain: ` New${n}.School.edu ` })).json.tenant.customDomain).toBe(`new${n}.school.edu`);
  expect((await save(boss, { customDomain: "" })).json.tenant.customDomain).toBeNull();
});
