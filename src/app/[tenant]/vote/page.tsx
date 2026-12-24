import crypto from "crypto";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationMembers, audienceVotes } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { areFinalistsPublic } from "@/lib/domain/cycle";
import { PortalNav } from "@/components/PortalNav";
import { VoteBallotClient } from "@/components/VoteBallotClient";

export const dynamic = "force-dynamic";

function hashValue(val: string): string {
  const secret =
    process.env.OTP_SECRET ||
    process.env.BETTER_AUTH_SECRET ||
    "dev-insecure-vote-secret";
  return crypto.createHmac("sha256", secret).update(val).digest("hex");
}

export default async function VotePage({
  params,
}: {
  params: Promise<{ tenant: string }>;
}) {
  const { tenant: slug } = await params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) notFound();

  const [cycle, user] = await Promise.all([
    getActiveCycleForTenant(tenant.id),
    getCurrentUser(),
  ]);
  const roles = user
    ? await getTenantUserRoles(user, tenant.id, cycle?.id)
    : undefined;

  const finalistsPublic = cycle ? areFinalistsPublic(cycle) : false;
  const finalistRows = cycle && finalistsPublic
    ? await db
        .select({
          id: applications.id,
          businessName: applications.businessName,
          summary: applications.summary,
          college: applications.college,
          pitchOrder: applications.pitchOrder,
        })
        .from(applications)
        .where(
          and(
            eq(applications.tenantId, tenant.id),
            eq(applications.cycleId, cycle.id),
            eq(applications.status, "finalist")
          )
        )
        .orderBy(asc(applications.pitchOrder), asc(applications.businessName))
    : [];

  const finalists = await Promise.all(
    finalistRows.map(async (f, i) => {
      const mems = await db
        .select({ fullName: applicationMembers.fullName })
        .from(applicationMembers)
        .where(eq(applicationMembers.applicationId, f.id));
      return {
        ...f,
        pitchOrder: f.pitchOrder ?? i + 1,
        founders: mems.map((m) => m.fullName).join(", "),
      };
    })
  );

  let initialVotedId: string | null = null;
  if (cycle) {
    const cookieStore = await cookies();
    const raw = cookieStore.get(`pc_voter_${cycle.id}`)?.value;
    if (raw) {
      const token = raw.split(".")[0];
      if (token) {
        const [existing] = await db
          .select({ applicationId: audienceVotes.applicationId })
          .from(audienceVotes)
          .where(
            and(
              eq(audienceVotes.cycleId, cycle.id),
              eq(audienceVotes.voterTokenHash, hashValue(token))
            )
          )
          .limit(1);
        initialVotedId = existing?.applicationId ?? null;
      }
    }
  }

  return (
    <div style={{ minHeight: "100vh", background: "var(--paper)" }}>
      <PortalNav
        tenantSlug={tenant.slug}
        tenantName={tenant.shortName}
        logoUrl={tenant.theme.logoLightUrl}
        cycleYear={cycle?.year}
        cyclePhase={cycle?.phase}
        user={user}
        roles={roles}
      />
      <VoteBallotClient
        tenantSlug={tenant.slug}
        tenantName={tenant.name}
        cycleYear={cycle?.year ?? new Date().getFullYear()}
        open={Boolean(cycle?.peoplesChoiceOpen && finalistsPublic)}
        finalists={finalists}
        initialVotedId={initialVotedId}
      />
    </div>
  );
}
