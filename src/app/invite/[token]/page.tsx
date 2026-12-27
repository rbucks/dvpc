import Link from "next/link";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { cycleRoles, cycles, tenants } from "@/db/schema";
import { getCurrentUser, normalEmail } from "@/lib/session";
import { AcceptInviteButton } from "@/components/AcceptInviteButton";
import { EmailVerificationBanner } from "@/components/EmailVerificationBanner";

export const dynamic = "force-dynamic";

export default async function InvitePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const [invite] = await db
    .select({
      id: cycleRoles.id,
      role: cycleRoles.role,
      displayName: cycleRoles.displayName,
      invitedEmail: cycleRoles.invitedEmail,
      tenantName: tenants.name,
      tenantSlug: tenants.slug,
      cycleYear: cycles.year,
      isActive: cycleRoles.isActive,
      userId: cycleRoles.userId,
      invitedBy: cycleRoles.invitedBy,
    })
    .from(cycleRoles)
    .innerJoin(tenants, eq(cycleRoles.tenantId, tenants.id))
    .innerJoin(cycles, eq(cycleRoles.cycleId, cycles.id))
    .where(eq(cycleRoles.inviteToken, token))
    .limit(1);

  const user = await getCurrentUser();
  const isAdminInvite = invite?.role === "admin";
  // Signing in at the invited address can attach the invite before this page loads it.
  const works =
    invite?.isActive && (!isAdminInvite || Boolean(invite.userId || invite.invitedBy));
  // An admin invite works only for the address it was sent to. Someone else who has the
  // link is told so, without being shown the address.
  const isInvitee = Boolean(
    invite && user && normalEmail(user.email) === normalEmail(invite.invitedEmail)
  );
  const isForSomeoneElse =
    isAdminInvite && Boolean(user) && !isInvitee && invite.userId !== user?.id;

  return (
    <div style={{ minHeight: "100vh", background: "var(--paper)", padding: "64px 20px" }}>
      <div className="portal-card" style={{ maxWidth: 520, margin: "0 auto" }}>
        {!invite || !works ? (
          <>
            <div className="mono-tag">Invalid invite</div>
            <h1 className="font-display" style={{ fontSize: 38, color: "var(--navy)", margin: "8px 0 12px" }}>
              Invite not found
            </h1>
            <p style={{ color: "var(--ink-2)" }}>
              This invitation link may have expired or been replaced. Contact your
              competition organizer for a fresh invite.
            </p>
            <Link href="/" className="cta-btn">
              Back home
            </Link>
          </>
        ) : (
          <>
            <div className="mono-tag">{invite.tenantName}</div>
            <h1 className="font-display" style={{ fontSize: 40, lineHeight: 0.98, color: "var(--navy)", margin: "8px 0 12px" }}>
              You&apos;re invited as a {invite.role}
            </h1>
            <p style={{ color: "var(--ink-2)", marginBottom: 22 }}>
              <strong>
                {isAdminInvite && !isInvitee
                  ? "The person this was sent to"
                  : invite.displayName || invite.invitedEmail}
              </strong>{" "}
              has been invited to serve as a <strong>{invite.role}</strong> for the{" "}
              <strong>{invite.cycleYear}</strong> {invite.tenantName}.
            </p>
            {isForSomeoneElse ? (
              <p role="alert" style={{ color: "#991b1b" }}>
                You are signed in as {user?.email}, but this invite was sent to a
                different address. Sign in with that address, or ask your organizer to
                invite this one.
              </p>
            ) : user && !user.emailVerified ? (
              <EmailVerificationBanner
                email={user.email}
                emailVerified={false}
                callbackURL={`/invite/${token}`}
              />
            ) : user ? (
              <AcceptInviteButton token={token} />
            ) : (
              <div style={{ display: "grid", gap: 10 }}>
                <Link
                  href={`/signup?next=${encodeURIComponent(`/invite/${token}`)}`}
                  className="cta-btn lg"
                  style={{ width: "100%" }}
                >
                  Create Account to Accept →
                </Link>
                <Link
                  href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}
                  className="cta-btn ghost lg"
                  style={{ width: "100%" }}
                >
                  Sign In to Existing Account
                </Link>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
