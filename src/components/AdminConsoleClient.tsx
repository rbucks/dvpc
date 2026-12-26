"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Download,
  Eye,
  RefreshCw,
  Shuffle,
  Trash2,
  Trophy,
} from "lucide-react";
import type { MissingScores, RemovedScore, SameJudge, UncountedScore } from "@/lib/domain/judging";
import { showAverage } from "@/lib/domain/rubric";
import { formatPhoneDisplay } from "@/lib/domain/phone";
import {
  nextAlternateOrder,
  reorderPitchOrder,
  sortAlternatesByOrder,
  sortByPitchOrder,
} from "@/lib/domain/admin";
import {
  peoplesChoiceStatus,
  type PeoplesChoiceResults,
} from "@/lib/domain/peoples-choice";
import {
  AWARD_LABELS,
  AWARDS,
  pickWinner,
  reviewWinners,
  selectedWinners,
  teamInTwoPlaces,
  type AwardPicks,
} from "@/lib/domain/award-picks";
import type { EmailState } from "@/lib/domain/email-record";
import {
  AdminCycleEditor,
  type AdminCycleData,
} from "@/components/AdminCycleEditor";
import { AdminApplicationDrawer } from "@/components/AdminApplicationDrawer";

type TabKey = "overview" | "applications" | "screening" | "deliberation" | "settings";

interface TenantData {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  customDomain: string | null;
  theme: { primary: string; secondary: string };
}

interface AppRow {
  id: string;
  businessName: string;
  summary: string;
  college: string;
  enrollmentType: string;
  status: string;
  initialDeckUrl: string | null;
  initialDeckSlideCount: number | null;
  finalDeckUrl: string | null;
  finalistConfirmed: boolean | null;
  pitchOrder: number | null;
  alternateOrder: number | null;
  deadlineOverrideUntil: string | null;
  leadName: string;
  leadEmail: string;
  leadPhone: string | null;
  members: { fullName: string; email: string }[];
}

interface RosterMember {
  id: string;
  invitedEmail: string;
  displayName: string | null;
  titleOrAffiliation: string | null;
  role: string;
  isActive: boolean;
  isStandIn: boolean;
  acceptedAt: string | null;
  inviteToken: string | null;
  invitedByName?: string | null;
  needsNewInvite: boolean;
  /** The invite's last email, or null if none is recorded or the invite was accepted. */
  emailState: EmailState | null;
  sameJudge: SameJudge | null;
  pendingInvites: { email: string; role: string; year: number }[];
}

interface LeaderboardRow {
  id: string;
  rank: number;
  businessName: string;
  leadName: string;
  leadEmail: string;
  leadPhone: string | null;
  college: string;
  status: string;
  pitchOrder?: number | null;
  alternateOrder?: number | null;
  /** The email about the current status, or null if none was sent. */
  emailState: EmailState | null;
  reviewCount: number;
  assignedCount: number;
  averageScore: number | null;
  spread: number;
  discrepancyFlag: boolean;
  multiEntryConflict: boolean;
  submittedScores: { screenerName: string; totalScore: number }[];
}

interface DeliberationData {
  cycle: { id: string };
  judges: { userId: string; name: string; removed?: boolean; otherEntries: string[] }[];
  leaderboard: {
    applicationId: string;
    businessName: string;
    pitchOrder: number | null;
    awardRank: string | null;
    rank: number;
    isTie: boolean;
    submittedJudgeCount: number;
    averageScore: number | null;
    judgeScores: {
      judgeUserId: string;
      judgeName: string;
      totalScore: number | null;
      isDraft: boolean;
      submitted: boolean;
      recusalReason: string | null;
      recusedAsScreener: boolean;
    }[];
  }[];
  missingScores: MissingScores[];
  removedScores: RemovedScore[];
  uncountedScores: UncountedScore[];
  peoplesChoice: PeoplesChoiceResults & { totalVotes: number };
}

interface LogRow {
  id: string;
  channel: string;
  provider: string;
  recipient: string;
  subject: string | null;
  body: string;
  status: string;
  createdAt: string;
}

const DIALOG = {
  remove_panelist: { title: "Remove Panelist?", confirm: "Yes, Remove" },
  deactivate_admin: { title: "Deactivate Admin?", confirm: "Yes, Deactivate" },
  promote_alternate: { title: "Promote Alternate to Finalist?", confirm: "Yes, Promote & Notify" },
  publish_results: { title: "Publish Results?", confirm: "Yes, Publish" },
  restore: { title: "Restore This Team?", confirm: "Yes, Restore" },
  resend_email: { title: "Send Email Again?", confirm: "Yes, Send Again" },
  resend_invite: { title: "Send Email Again?", confirm: "Yes, Send Again" },
};

const EMAIL_STATE_LABELS: Record<EmailState, string> = {
  sent: "Email sent",
  sending: "Sending email…",
  failed: "Email failed",
  unknown: "Email not confirmed",
};

const EMAIL_STATE_COLORS: Record<EmailState, string> = {
  sent: "var(--ink-3)",
  sending: "var(--ink-3)",
  failed: "#991b1b",
  unknown: "#b45309",
};

/** What to tell the organizer if an invite was saved but its email did not go out. */
export function inviteEmailProblem(
  member: Pick<RosterMember, "invitedEmail" | "role" | "acceptedAt" | "inviteToken">,
  email: EmailState | null
): string | null {
  const who = member.invitedEmail;
  if (email !== "failed" && email !== "unknown") return null;
  const saved = member.acceptedAt
    ? `${who} already has access as ${member.role}`
    : `The invite for ${who} is saved`;
  const other =
    !member.acceptedAt && member.inviteToken
      ? ", or send them the link yourself with Copy Invite Link"
      : "";
  return email === "failed"
    ? `${saved}, but the email could not be sent. Use Send Email Again in the roster${other}.`
    : `${saved}, but we could not confirm that the email was sent. Ask them before sending it again${other}.`;
}

/** Judge scores that are not in yet. It is a warning only: winners can still be chosen. */
function MissingScoresNotice({ missing, judges }: { missing: MissingScores[]; judges: number }) {
  if (!missing.length && judges > 0) return null;
  return (
    <div
      role="alert"
      style={{ background: "#fef3c7", border: "1px solid #d97706", color: "#92400e", padding: 12, fontSize: 14, marginBottom: 14 }}
    >
      {judges === 0 && missing.length === 0 ? (
        <strong>There are no judges on the roster, so there are no scores.</strong>
      ) : (
        <>
          <strong>Some judge scores are missing.</strong> The averages below leave them out.
          You can still choose and publish winners.
          <ul style={{ margin: "8px 0 0", paddingLeft: 20 }}>
            {missing.map((m) => (
              <li key={m.applicationId}>
                <strong>{m.businessName}:</strong>{" "}
                {m.judges.map((j) => (j.why === "no score" ? j.name : `${j.name} (${j.why})`)).join(", ")}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Recusals that took a submitted score with them, which changes the averages. */
function RemovedScoresNotice({ removed }: { removed: RemovedScore[] }) {
  if (!removed.length) return null;
  return (
    <div
      role="alert"
      style={{ background: "#fef3c7", border: "1px solid #d97706", color: "#92400e", padding: 12, fontSize: 14, marginBottom: 14 }}
    >
      <strong>Recusals that removed a submitted score.</strong> The averages no longer include
      these scores.
      <ul style={{ margin: "8px 0 0", paddingLeft: 20 }}>
        {removed.map((r) => (
          <li key={`${r.businessName}:${r.judge}`}>
            <strong>{r.businessName}:</strong> {r.judge}
            {!r.known && " (an earlier recusal; whether it removed a score was not recorded)"}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What an admin's removal or deactivation cancels, before the organizer confirms it. */
function InvitesToCancel({ invites, year }: { invites: RosterMember["pendingInvites"]; year: number }) {
  if (!invites.length) return <p style={{ margin: "10px 0 0" }}>They have no pending invites to cancel.</p>;
  return (
    <div style={{ marginTop: 10 }}>
      These invites they sent stop working, because nobody has accepted them yet:
      <ul style={{ margin: "8px 0", paddingLeft: 20 }}>
        {invites.map((i) => (
          <li key={`${i.year}:${i.email}:${i.role}`}>
            {i.email} ({i.role}{i.year !== year && `, ${i.year}`})
          </li>
        ))}
      </ul>
      Invite again the people you still want.
    </div>
  );
}

/** Submitted scores that are in no average, because their account is not a judge here. */
function UncountedScoresNotice({ uncounted }: { uncounted: UncountedScore[] }) {
  if (!uncounted.length) return null;
  return (
    <div
      role="alert"
      style={{ background: "#fef3c7", border: "1px solid #d97706", color: "#92400e", padding: 12, fontSize: 14, marginBottom: 14 }}
    >
      <strong>Submitted scores that are not counted.</strong> The accounts that gave them are not
      judges on the roster, so the averages leave them out. To count them, invite the address
      shown as a judge. If that invite was already opened by another account, remove it first.
      <ul style={{ margin: "8px 0 0", paddingLeft: 20 }}>
        {uncounted.map((u) => (
          <li key={`${u.businessName}:${u.account}`}>
            <strong>{u.businessName}:</strong> {u.account}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Judges with more than one roster entry. They count once, so the organizer is told. */
function SameJudgeNotice({ judges }: { judges: DeliberationData["judges"] }) {
  const twice = judges.filter((j) => j.otherEntries.length > 0);
  if (!twice.length) return null;
  return (
    <div role="status" style={{ background: "var(--bone)", border: "1px solid var(--rule)", padding: 12, fontSize: 14, marginBottom: 14 }}>
      <strong>One account, more than one judge entry.</strong> Each of these judges counts once.
      <ul style={{ margin: "8px 0 0", paddingLeft: 20 }}>
        {twice.map((j) => (
          <li key={j.userId}>
            <strong>{j.name}</strong> is also on the roster as {j.otherEntries.join(", ")}
          </li>
        ))}
      </ul>
    </div>
  );
}

function sameJudgeText({ countsAs, others }: SameJudge, isActive: boolean): string {
  const list = others
    .map((o) => `${o.name} (${o.email}${o.isActive ? "" : ", inactive"})`)
    .join(", ");
  const effect = isActive
    ? `They count as one judge, ${countsAs}.`
    : `They can still judge, as ${countsAs}.`;
  return `Same account as ${list}. ${effect}`;
}

/** What an organizer has to look at after an admin was removed or deactivated. */
export function afterRemoval(d: {
  cancelled: { email: string; role: string }[];
  invitedAdmins: { name: string; email: string }[];
}): string {
  const invites = d.cancelled.map((c) => `${c.email} (${c.role})`).join(", ");
  const admins = d.invitedAdmins.map((a) => `${a.name} (${a.email})`).join(", ");
  return (
    (invites &&
      ` Pending invites they had sent no longer work: ${invites}. Invite again the people you still want.`) +
    (admins && ` Admins they invited who still have access: ${admins}. Check that each should.`)
  );
}

function localDatetimeToIso(raw: string): string | null {
  if (!raw.trim()) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function AdminConsoleClient({
  tenant: initialTenant,
  canEditDomain,
  activeCycle: initialCycle,
  allCycles: initialAllCycles,
}: {
  tenant: TenantData;
  canEditDomain: boolean;
  activeCycle: AdminCycleData;
  allCycles: AdminCycleData[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("overview");
  const [tenant, setTenant] = useState(initialTenant);
  const [cycle, setCycle] = useState<AdminCycleData>(initialCycle);
  const [cyclesList, setCyclesList] = useState<AdminCycleData[]>(initialAllCycles);
  const [showCycleEditor, setShowCycleEditor] = useState(false);

  const [apps, setApps] = useState<AppRow[]>([]);
  const [inspectAppId, setInspectAppId] = useState<string | null>(null);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [pitchOrderIds, setPitchOrderIds] = useState<string[]>([]);
  const [altOrderDrafts, setAltOrderDrafts] = useState<Record<string, string>>({});

  const [deliberation, setDeliberation] = useState<DeliberationData | null>(null);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Confirmation modal for destructive / email-triggering admin actions
  const [confirmAction, setConfirmAction] = useState<
    | { kind: "remove_panelist"; member: RosterMember }
    | { kind: "deactivate_admin"; member: RosterMember }
    | { kind: "promote_alternate"; app: LeaderboardRow }
    | { kind: "publish_results" }
    | { kind: "restore"; app: LeaderboardRow }
    | { kind: "resend_email"; app: LeaderboardRow }
    | { kind: "resend_invite"; member: RosterMember }
    | null
  >(null);

  // Invite form
  const [invEmail, setInvEmail] = useState("");
  const [invName, setInvName] = useState("");
  const [invRole, setInvRole] = useState<"screener" | "judge" | "admin">("screener");
  const [invStandIn, setInvStandIn] = useState(false);

  // Award selections
  const [awardPicks, setAwardPicks] = useState<AwardPicks | null>(null);
  const winners = deliberation && selectedWinners(deliberation, awardPicks);
  const pcStatus =
    deliberation &&
    winners &&
    peoplesChoiceStatus(deliberation.peoplesChoice, winners.peoplesChoice);
  const doubleWinner = deliberation && winners && teamInTwoPlaces(deliberation, winners);

  // Settings form
  const [primaryColor, setPrimaryColor] = useState(tenant.theme.primary);
  const [secondaryColor, setSecondaryColor] = useState(tenant.theme.secondary);
  const [customDomain, setCustomDomain] = useState(tenant.customDomain || "");

  // Create cycle form
  const [newYear, setNewYear] = useState(String(cycle.year + 1));
  const [newTitle, setNewTitle] = useState(tenant.name);
  const [newVenue, setNewVenue] = useState(cycle.venue || "");
  const [newOpensAt, setNewOpensAt] = useState("");
  const [newDeadlineAt, setNewDeadlineAt] = useState("");
  const [newAnnouncedAt, setNewAnnouncedAt] = useState("");
  const [newFinalAt, setNewFinalAt] = useState("");
  const [newMakeActive, setNewMakeActive] = useState(false);

  const syncLeaderboardDerivedState = useCallback((rows: LeaderboardRow[]) => {
    const finalists = sortByPitchOrder(
      rows.filter((r) => r.status === "finalist")
    );
    setPitchOrderIds(finalists.map((f) => f.id));

    const alts = rows.filter((r) => r.status === "alternate");
    setAltOrderDrafts(
      Object.fromEntries(
        alts.map((a) => [a.id, a.alternateOrder ? String(a.alternateOrder) : ""])
      )
    );
  }, []);

  const loadData = useCallback(
    async (targetTab: TabKey) => {
      setError(null);
      if (targetTab === "applications") {
        const r = await fetch(`/api/tenants/${tenant.slug}/admin/applications`);
        if (r.ok) {
          const d = await r.json();
          setApps(d.applications || []);
        }
      } else if (targetTab === "screening") {
        const [rRoster, rBoard] = await Promise.all([
          fetch(`/api/tenants/${tenant.slug}/admin/roster`),
          fetch(`/api/tenants/${tenant.slug}/admin/screening/leaderboard`),
        ]);
        if (rRoster.ok) {
          const d = await rRoster.json();
          setRoster(d.roster || []);
        }
        if (rBoard.ok) {
          const d = await rBoard.json();
          const rows: LeaderboardRow[] = d.leaderboard || [];
          setLeaderboard(rows);
          syncLeaderboardDerivedState(rows);
        }
      } else if (targetTab === "deliberation") {
        const r = await fetch(`/api/tenants/${tenant.slug}/admin/deliberation`);
        if (r.ok) {
          const d: DeliberationData = await r.json();
          setDeliberation(d);
          return d;
        }
        return null;
      } else if (targetTab === "settings") {
        const r = await fetch(`/api/tenants/${tenant.slug}/admin/messages`);
        if (r.ok) {
          const d = await r.json();
          setLogs(d.logs || []);
        }
      }
      return null;
    },
    [tenant.slug, syncLeaderboardDerivedState]
  );

  useEffect(() => {
    loadData(tab);
  }, [tab, loadData]);

  async function patchCycle(
    updates: Record<string, unknown>,
    message: string,
    targetCycleId?: string
  ) {
    setBusy(true);
    setNotice(null);
    setError(null);
    const id = targetCycleId ?? cycle.id;
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/cycles`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cycleId: id, ...updates }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setError(d.error || "Update failed.");
      return;
    }
    const updated: AdminCycleData = d.cycle;
    if (updated.isActive || updated.id === cycle.id) {
      setCycle(updated);
    }
    setCyclesList((prev) =>
      prev.map((c) => {
        if (c.id === updated.id) return updated;
        if (updated.isActive) return { ...c, isActive: false };
        return c;
      })
    );
    setNotice(message);
    router.refresh();
  }

  async function inviteMember(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/roster`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: invEmail,
        displayName: invName || undefined,
        role: invRole,
        isStandIn: invStandIn,
      }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setError(d.error || "Invite failed.");
      return;
    }
    setInvEmail("");
    setInvName("");
    setInvStandIn(false);
    const problem = inviteEmailProblem(d.member, d.email);
    if (!problem) setNotice(`Invited ${d.member.invitedEmail} as ${d.member.role}.`);
    await loadData("screening");
    setError(problem);
  }

  async function resendInvite(member: RosterMember) {
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/roster/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: member.id,
        // An email that may have arrived is sent again only after the dialog.
        evenIfUnknown: member.emailState === "unknown",
      }),
    });
    const d = await r.json();
    setBusy(false);
    setConfirmAction(null);
    if (r.ok && d.email === "sent") setNotice(`Sent the email to ${member.invitedEmail}.`);
    await loadData("screening");
    setError(r.ok ? inviteEmailProblem(d.member, d.email) : d.error || "Could not send the email.");
  }

  /** Loads the roster again first, because the dialog names an admin's pending invites. */
  async function askAboutPanelist(
    kind: "remove_panelist" | "deactivate_admin",
    member: RosterMember
  ) {
    if (member.role !== "admin") return setConfirmAction({ kind, member });
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/roster`);
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setError(d.error || "Could not load the roster.");
      return;
    }
    setRoster(d.roster);
    const current = (d.roster as RosterMember[]).find((m) => m.id === member.id);
    if (current) setConfirmAction({ kind, member: current });
    else setError("This person is no longer on the roster.");
  }

  async function togglePanelistActive(member: RosterMember) {
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/roster`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: member.id, isActive: !member.isActive }),
    });
    const d = await r.json();
    setBusy(false);
    setConfirmAction(null);
    if (!r.ok) {
      setError(d.error || "Could not update panelist.");
      return;
    }
    await loadData("screening");
    setNotice(
      d.member.isActive
        ? `Reactivated ${member.displayName || member.invitedEmail}.`
        : `Deactivated ${member.displayName || member.invitedEmail}.${afterRemoval(d)}`
    );
  }

  async function removePanelist(member: RosterMember) {
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(
      `/api/tenants/${tenant.slug}/admin/roster?id=${encodeURIComponent(member.id)}`,
      { method: "DELETE" }
    );
    const d = await r.json();
    setBusy(false);
    setConfirmAction(null);
    if (!r.ok) {
      setError(d.error || "Could not remove panelist.");
      return;
    }
    await loadData("screening");
    setNotice(
      `Removed ${member.displayName || member.invitedEmail} from roster.${afterRemoval(d)}`
    );
  }

  async function copyInviteLink(member: RosterMember) {
    if (!member.inviteToken) return;
    const url = `${window.location.origin}/invite/${member.inviteToken}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInviteId(member.id);
      setTimeout(() => {
        setCopiedInviteId((curr) => (curr === member.id ? null : curr));
      }, 2500);
    } catch {
      setNotice(`Invite link: ${url}`);
    }
  }

  async function runAutoAssign() {
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(
      `/api/tenants/${tenant.slug}/admin/screening/auto-assign`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetPerApplication: 2 }),
      }
    );
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setError(d.error || "Auto-assign failed.");
      return;
    }
    setNotice(
      `Created ${d.createdCount} balanced assignment(s) across ${d.screenerCount} screeners and ${d.applicationCount} applications.`
    );
    loadData("screening");
  }

  async function setAppStatus(
    applicationId: string,
    status: "finalist" | "alternate" | "not_selected" | "withdrawn",
    notify = false,
    alternateOrder?: number | null
  ) {
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/finalists`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "set_status",
        applicationId,
        status,
        ...(alternateOrder !== undefined ? { alternateOrder } : {}),
        notify,
      }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      // The screen may be out of date, for example if the team has just withdrawn.
      await loadData("screening");
      setError(d.error || "Status update failed.");
      return;
    }
    setNotice(
      `Updated status to ${status}${
        alternateOrder ? ` (#${alternateOrder})` : ""
      }${d.emailed ? " (email sent)" : ""}.`
    );
    await loadData("screening");
    setError(emailProblem(d.email));
  }

  /** What to tell the organizer if a status was saved but its email did not go out. */
  function emailProblem(email: EmailState | null): string | null {
    if (email === "failed") {
      return "The email could not be sent. Use Send Email Again in the leaderboard.";
    }
    if (email === "unknown") {
      return "We could not confirm that the email was sent. Check with the team before sending it again.";
    }
    return null;
  }

  async function resendEmail(app: LeaderboardRow) {
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/finalists`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "resend_email",
        applicationId: app.id,
        // An email that may have arrived is sent again only after the dialog.
        evenIfUnknown: app.emailState === "unknown",
      }),
    });
    const d = await r.json();
    setBusy(false);
    setConfirmAction(null);
    if (r.ok && d.emailed) setNotice(`Sent the email to "${app.businessName}".`);
    await loadData("screening");
    setError(r.ok ? emailProblem(d.email) : d.error || "Could not send the email.");
  }

  async function restoreApplication(app: LeaderboardRow) {
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/finalists`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "restore", applicationId: app.id }),
    });
    const d = await r.json();
    setBusy(false);
    setConfirmAction(null);
    if (r.ok) {
      setNotice(
        d.application.status === "draft"
          ? `Restored "${app.businessName}" as a draft, because it was never submitted. No email was sent.`
          : `Restored "${app.businessName}" to under review. No email was sent.`
      );
    }
    await loadData("screening");
    if (!r.ok) setError(d.error || "Could not restore the team.");
  }

  async function savePitchOrder() {
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/finalists`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "set_pitch_order",
        order: pitchOrderIds,
      }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setError(d.error || "Could not save pitch order.");
      return;
    }
    setNotice("Saved finalist pitch order.");
    loadData("screening");
  }

  async function executePromoteAlternate(app: LeaderboardRow) {
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/finalists`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "promote_alternate",
        alternateApplicationId: app.id,
      }),
    });
    const d = await r.json();
    setBusy(false);
    setConfirmAction(null);
    if (!r.ok) {
      await loadData("screening");
      setError(d.error || "Could not promote alternate.");
      return;
    }
    setNotice(
      `Promoted "${app.businessName}" to Finalist${
        d.emailed ? " (notification email sent)" : ""
      }.`
    );
    await loadData("screening");
    setError(emailProblem(d.email));
  }

  /** Gets the current counts, then asks the organizer to confirm against them. */
  async function reviewResults() {
    setBusy(true);
    setNotice(null);
    const loaded = await loadData("deliberation").catch(() => null);
    setBusy(false);
    if (!loaded) {
      setError("Could not load the current vote counts. Nothing was published.");
      return;
    }
    if (loaded.cycle?.id !== cycle.id) {
      setError(
        "The active cycle has changed. Nothing was published. Reload the page and choose the winners again."
      );
      return;
    }
    setConfirmAction({ kind: "publish_results" });
  }

  async function publishResults(publish: boolean) {
    if (!deliberation || !winners) return;
    const cycleId = deliberation.cycle.id;
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/results`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cycleId,
        firstPlaceId: winners.first || null,
        secondPlaceId: winners.second || null,
        thirdPlaceId: winners.third || null,
        peoplesChoiceId: winners.peoplesChoice || null,
        publish,
      }),
    });
    const d = await r.json();
    setBusy(false);
    setConfirmAction(null);
    if (!r.ok) {
      setError(d.error || "Could not save results.");
      return;
    }
    // What was just saved are the saved winners now, no longer unsaved picks.
    setAwardPicks(null);
    const ranks = { [winners.first]: "1st", [winners.second]: "2nd", [winners.third]: "3rd" };
    setDeliberation(
      (prev) =>
        prev && {
          ...prev,
          leaderboard: prev.leaderboard.map((row) => ({
            ...row,
            awardRank: ranks[row.applicationId] ?? null,
          })),
          peoplesChoice: {
            ...prev.peoplesChoice,
            savedWinnerId: winners.peoplesChoice || null,
          },
        }
    );
    setCycle((c) =>
      c.id === cycleId
        ? { ...c, resultsPublished: publish, phase: publish ? "completed" : c.phase }
        : c
    );
    setNotice(
      publish
        ? "Results published live to the homepage!"
        : "Award selections saved (not published yet)."
    );
    router.refresh();
  }

  async function saveTenantSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(canEditDomain ? { customDomain: customDomain.trim() || null } : {}),
        theme: { primary: primaryColor, secondary: secondaryColor },
      }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setError(d.error || "Could not save settings.");
      return;
    }
    setTenant(d.tenant);
    setNotice("Tenant settings saved.");
    router.refresh();
  }

  async function createNewCycle(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    const y = Number(newYear);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/cycles`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        year: y,
        slug: String(y),
        title: newTitle.trim(),
        venue: newVenue.trim(),
        opensAt: localDatetimeToIso(newOpensAt),
        deadlineAt: localDatetimeToIso(newDeadlineAt),
        finalistsAnnouncedAt: localDatetimeToIso(newAnnouncedAt),
        finalEventAt: localDatetimeToIso(newFinalAt),
        makeActive: newMakeActive,
      }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setError(d.error || "Could not create cycle.");
      return;
    }
    const created: AdminCycleData = d.cycle;
    setCyclesList((prev) => {
      const updatedPrev = created.isActive
        ? prev.map((c) => ({ ...c, isActive: false }))
        : prev;
      return [created, ...updatedPrev].sort((a, b) => b.year - a.year);
    });
    if (created.isActive) {
      setCycle(created);
    }
    setNewYear(String(y + 1));
    setNewOpensAt("");
    setNewDeadlineAt("");
    setNewAnnouncedAt("");
    setNewFinalAt("");
    setNewMakeActive(false);
    setNotice(
      created.isActive
        ? `Created and activated ${y} cycle.`
        : `Created ${y} cycle draft.`
    );
    router.refresh();
  }

  function runConfirmed() {
    if (!confirmAction) return;
    switch (confirmAction.kind) {
      case "remove_panelist":
        return removePanelist(confirmAction.member);
      case "deactivate_admin":
        return togglePanelistActive(confirmAction.member);
      case "publish_results":
        return publishResults(true);
      case "promote_alternate":
        return executePromoteAlternate(confirmAction.app);
      case "restore":
        return restoreApplication(confirmAction.app);
      case "resend_email":
        return resendEmail(confirmAction.app);
      case "resend_invite":
        return resendInvite(confirmAction.member);
    }
  }

  const filteredApps = apps.filter((a) => {
    const q = search.toLowerCase().trim();
    if (!q) return true;
    return (
      a.businessName.toLowerCase().includes(q) ||
      a.leadName.toLowerCase().includes(q) ||
      a.leadEmail.toLowerCase().includes(q) ||
      (a.leadPhone || "").includes(q) ||
      a.college.toLowerCase().includes(q)
    );
  });

  const finalistById = new Map(
    leaderboard.filter((r) => r.status === "finalist").map((r) => [r.id, r])
  );
  const orderedFinalists = pitchOrderIds
    .map((id) => finalistById.get(id))
    .filter((r): r is LeaderboardRow => Boolean(r));
  const orderedAlternates = sortAlternatesByOrder(
    leaderboard.filter((r) => r.status === "alternate")
  );

  const tabs: { key: TabKey; label: string }[] = [
    { key: "overview", label: "Overview & Cycle" },
    { key: "applications", label: "Applications" },
    { key: "screening", label: "Screening & Roster" },
    { key: "deliberation", label: "Deliberation & Results" },
    { key: "settings", label: "Settings & Logs" },
  ];

  return (
    <main style={{ maxWidth: 1320, margin: "28px auto 72px", padding: "0 24px", display: "grid", gap: 22 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap" }}>
        <div>
          <div className="mono-tag">Organizer Console · /{tenant.slug}</div>
          <h1 className="font-display" style={{ fontSize: 44, lineHeight: 0.95, color: "var(--navy)", margin: "4px 0" }}>
            {tenant.shortName} · {cycle.year} Admin
          </h1>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link href={`/${tenant.slug}`} className="cta-btn ghost sm">
            View Public Site
          </Link>
          <a
            href={`/api/tenants/${tenant.slug}/admin/applications?format=csv`}
            className="cta-btn ghost sm"
          >
            <Download size={14} /> Export CSV
          </a>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", borderBottom: "2px solid var(--navy)", paddingBottom: 10 }}>
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={tab === t.key ? "cta-btn sm" : "cta-btn ghost sm"}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" style={{ background: "#fee2e2", border: "2px solid #dc2626", color: "#991b1b", padding: 12, fontSize: 14 }}>
          {error}
        </div>
      )}
      {notice && (
        <div role="status" style={{ background: "var(--sage-soft)", border: "2px solid var(--green)", color: "var(--green-deep)", padding: 12, fontSize: 14, fontWeight: 700 }}>
          {notice}
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {tab === "overview" && (
        <div style={{ display: "grid", gap: 22 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr", gap: 22, alignItems: "start" }}>
            <div className="portal-card" style={{ display: "grid", gap: 18 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <h2 className="font-display" style={{ fontSize: 30, color: "var(--navy)", margin: 0 }}>
                  Active Cycle Controls ({cycle.year})
                </h2>
                <button
                  type="button"
                  onClick={() => setShowCycleEditor((v) => !v)}
                  className="cta-btn ghost sm"
                >
                  {showCycleEditor ? "Hide Cycle Editor" : "Edit Dates, Venue, Prizes & Agenda"}
                </button>
              </div>
              <div>
                <label className="portal-label">Competition Lifecycle Phase</label>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {["upcoming", "open", "screening", "mentoring", "final", "completed"].map((ph) => (
                    <button
                      key={ph}
                      type="button"
                      disabled={busy}
                      onClick={() => patchCycle({ phase: ph }, `Phase set to ${ph}.`)}
                      className={cycle.phase === ph ? "cta-btn sm" : "cta-btn ghost sm"}
                    >
                      {ph}
                    </button>
                  ))}
                </div>
              </div>
              <div style={{ borderTop: "1px solid var(--rule)", paddingTop: 14, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <div className="portal-label" style={{ margin: 0 }}>Live People&apos;s Choice Ballot</div>
                  <div style={{ fontSize: 14, color: "var(--ink-2)" }}>
                    Status:{" "}
                    <strong>{cycle.peoplesChoiceOpen ? "OPEN for audience voting" : "Closed"}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    patchCycle(
                      { peoplesChoiceOpen: !cycle.peoplesChoiceOpen },
                      !cycle.peoplesChoiceOpen
                        ? "People's Choice voting is now OPEN!"
                        : "People's Choice voting closed."
                    )
                  }
                  className={cycle.peoplesChoiceOpen ? "cta-btn danger sm" : "cta-btn sm"}
                >
                  {cycle.peoplesChoiceOpen ? "Close Voting" : "Open Live Voting →"}
                </button>
              </div>

              {/* All Cycles + Atomic Activate */}
              <div style={{ borderTop: "1px solid var(--rule)", paddingTop: 14, display: "grid", gap: 10 }}>
                <div className="portal-label" style={{ margin: 0 }}>
                  All Cycles ({cyclesList.length})
                </div>
                <div style={{ display: "grid", gap: 8 }}>
                  {cyclesList.map((c) => (
                    <div
                      key={c.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                        padding: "8px 12px",
                        border: "1px solid var(--rule)",
                        background: c.id === cycle.id ? "var(--sage-soft)" : "#fff",
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <strong>{c.year}</strong>
                        <span style={{ fontSize: 13, color: "var(--ink-2)" }}>{c.title}</span>
                        <span className={c.id === cycle.id ? "portal-badge green" : "portal-badge"}>
                          {c.isActive ? "Active" : "Inactive"} · {c.phase}
                        </span>
                        {c.resultsPublished && (
                          <span className="portal-badge navy">Published</span>
                        )}
                      </div>
                      {c.id !== cycle.id && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            patchCycle(
                              { isActive: true },
                              `Activated ${c.year} cycle.`,
                              c.id
                            )
                          }
                          className="cta-btn ghost sm"
                        >
                          Activate Cycle
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Expanded Create Cycle Form */}
              <form
                onSubmit={createNewCycle}
                style={{
                  borderTop: "1px solid var(--rule)",
                  paddingTop: 14,
                  display: "grid",
                  gap: 12,
                }}
              >
                <div className="portal-label" style={{ margin: 0 }}>
                  Create New Competition Cycle
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "110px 1fr 1fr", gap: 10 }}>
                  <div>
                    <label className="portal-label">Year *</label>
                    <input
                      className="portal-input"
                      type="number"
                      min={2020}
                      max={2100}
                      value={newYear}
                      onChange={(e) => setNewYear(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label className="portal-label">Cycle Title *</label>
                    <input
                      className="portal-input"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label className="portal-label">Venue</label>
                    <input
                      className="portal-input"
                      placeholder="Diablo Room · Pleasant Hill"
                      value={newVenue}
                      onChange={(e) => setNewVenue(e.target.value)}
                    />
                  </div>
                </div>
                <div className="portal-two-col">
                  <div>
                    <label className="portal-label">Opens At</label>
                    <input
                      type="datetime-local"
                      className="portal-input"
                      value={newOpensAt}
                      onChange={(e) => setNewOpensAt(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="portal-label">Deadline At</label>
                    <input
                      type="datetime-local"
                      className="portal-input"
                      value={newDeadlineAt}
                      onChange={(e) => setNewDeadlineAt(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="portal-label">Finalists Announced At</label>
                    <input
                      type="datetime-local"
                      className="portal-input"
                      value={newAnnouncedAt}
                      onChange={(e) => setNewAnnouncedAt(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="portal-label">Final Event At</label>
                    <input
                      type="datetime-local"
                      className="portal-input"
                      value={newFinalAt}
                      onChange={(e) => setNewFinalAt(e.target.value)}
                    />
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
                    <input
                      type="checkbox"
                      checked={newMakeActive}
                      onChange={(e) => setNewMakeActive(e.target.checked)}
                    />
                    Activate immediately (deactivates current active cycle)
                  </label>
                  <button type="submit" disabled={busy} className="cta-btn sm">
                    Create Cycle
                  </button>
                </div>
              </form>
            </div>

            <div className="portal-card-bone" style={{ textAlign: "center", display: "grid", gap: 12, justifyItems: "center" }}>
              <div className="mono-tag">Project on Stage Screen</div>
              <h3 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}>
                People&apos;s Choice QR Code
              </h3>
              <img
                src={`/api/tenants/${tenant.slug}/admin/vote-qr`}
                alt="QR code for People's Choice ballot"
                style={{ width: 220, height: 220, border: "2px solid var(--navy)", background: "#fff", padding: 8 }}
              />
              <Link href={`/${tenant.slug}/vote`} className="cta-btn ghost sm">
                Open Ballot Page →
              </Link>
            </div>
          </div>

          {showCycleEditor && (
            <AdminCycleEditor
              tenantSlug={tenant.slug}
              cycle={cycle}
              onSaved={(updated, message) => {
                setCycle(updated);
                setCyclesList((prev) =>
                  prev.map((c) => (c.id === updated.id ? updated : c))
                );
                setError(null);
                setNotice(message);
                router.refresh();
              }}
              onError={(msg) => {
                setNotice(null);
                setError(msg);
              }}
            />
          )}
        </div>
      )}

      {/* TAB 2: APPLICATIONS */}
      {tab === "applications" && (
        <div className="portal-card" style={{ display: "grid", gap: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h2 className="font-display" style={{ fontSize: 30, color: "var(--navy)", margin: 0 }}>
              Applications ({filteredApps.length})
            </h2>
            <input
              className="portal-input"
              style={{ maxWidth: 320 }}
              placeholder="Search name, business, email, phone..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
              <thead>
                <tr style={{ borderBottom: "2px solid var(--navy)", textAlign: "left", fontFamily: "var(--narrow)", textTransform: "uppercase", fontSize: 12, color: "var(--ink-3)" }}>
                  <th style={{ padding: "10px 8px" }}>Business</th>
                  <th style={{ padding: "10px 8px" }}>Lead Applicant</th>
                  <th style={{ padding: "10px 8px" }}>Phone</th>
                  <th style={{ padding: "10px 8px" }}>College</th>
                  <th style={{ padding: "10px 8px" }}>Deck</th>
                  <th style={{ padding: "10px 8px" }}>Status</th>
                  <th style={{ padding: "10px 8px" }}>Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredApps.map((a) => (
                  <tr
                    key={a.id}
                    onClick={() => setInspectAppId(a.id)}
                    style={{ borderBottom: "1px solid var(--rule)", cursor: "pointer" }}
                  >
                    <td style={{ padding: "10px 8px" }}>
                      <div style={{ fontWeight: 700, color: "var(--navy)" }}>{a.businessName}</div>
                      <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
                        {a.members.length} member(s)
                        {a.deadlineOverrideUntil && (
                          <span className="portal-badge amber" style={{ marginLeft: 6 }}>
                            Extended
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding: "10px 8px" }}>
                      <div>{a.leadName}</div>
                      <div style={{ fontSize: 12, color: "var(--ink-3)" }}>{a.leadEmail}</div>
                    </td>
                    <td style={{ padding: "10px 8px" }}>
                      <div>{formatPhoneDisplay(a.leadPhone) || "—"}</div>
                    </td>
                    <td style={{ padding: "10px 8px" }}>{a.college}</td>
                    <td style={{ padding: "10px 8px" }} onClick={(e) => e.stopPropagation()}>
                      {a.initialDeckUrl ? (
                        <a href={a.initialDeckUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--green)", fontWeight: 700 }}>
                          {a.initialDeckSlideCount ?? "?"} slides
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td style={{ padding: "10px 8px" }}>
                      <span className={a.status === "finalist" ? "portal-badge green" : a.status === "withdrawn" ? "portal-badge red" : "portal-badge"}>
                        {a.status === "alternate" && a.alternateOrder
                          ? `alt #${a.alternateOrder}`
                          : a.status}
                      </span>
                    </td>
                    <td style={{ padding: "10px 8px" }} onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setInspectAppId(a.id)}
                        className="cta-btn ghost sm"
                      >
                        <Eye size={13} /> Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: SCREENING & ROSTER */}
      {tab === "screening" && (
        <div style={{ display: "grid", gap: 22 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1.2fr", gap: 20, alignItems: "start" }}>
            <div className="portal-card-bone" style={{ display: "grid", gap: 14 }}>
              <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}>
                Invite Screener / Judge / Admin
              </h2>
              <form onSubmit={inviteMember} style={{ display: "grid", gap: 10 }}>
                <input
                  className="portal-input"
                  type="email"
                  required
                  placeholder="reviewer@example.com"
                  value={invEmail}
                  onChange={(e) => setInvEmail(e.target.value)}
                />
                <input
                  className="portal-input"
                  placeholder="Display name"
                  value={invName}
                  onChange={(e) => setInvName(e.target.value)}
                />
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <select className="portal-select" value={invRole} onChange={(e) => setInvRole(e.target.value as "screener" | "judge" | "admin")}>
                    <option value="screener">Screener</option>
                    <option value="judge">Judge</option>
                    <option value="admin">Co-Admin</option>
                  </select>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, whiteSpace: "nowrap" }}>
                    <input type="checkbox" checked={invStandIn} onChange={(e) => setInvStandIn(e.target.checked)} />
                    Stand-in
                  </label>
                </div>
                <button type="submit" disabled={busy} className="cta-btn sm">
                  Send Invite →
                </button>
              </form>
            </div>

            <div className="portal-card" style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}>
                  Panel Roster ({roster.length})
                </h2>
                <button type="button" disabled={busy} onClick={runAutoAssign} className="cta-btn sm">
                  <Shuffle size={14} /> Auto-Assign 2 Screeners
                </button>
              </div>
              <div style={{ display: "grid", gap: 8 }}>
                {roster.map((m) => (
                  <div
                    key={m.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      flexWrap: "wrap",
                      padding: 10,
                      border: "1px solid var(--rule)",
                      opacity: m.isActive ? 1 : 0.65,
                      fontSize: 14,
                    }}
                  >
                    <div>
                      <strong>{m.displayName || m.invitedEmail}</strong>{" "}
                      <span className="portal-badge">{m.role}</span>
                      {m.isStandIn && (
                        <span className="portal-badge amber" style={{ marginLeft: 4 }}>
                          Stand-in
                        </span>
                      )}
                      {!m.isActive && (
                        <span className="portal-badge red" style={{ marginLeft: 4 }}>
                          Inactive
                        </span>
                      )}
                      <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
                        {m.invitedEmail} · {m.acceptedAt ? "Accepted" : "Pending invite"}
                        {m.invitedByName && ` · Invited by ${m.invitedByName}`}
                        {m.needsNewInvite && (
                          <div style={{ color: "#b45309" }}>
                            This older admin invite no longer works. Invite this address
                            again.
                          </div>
                        )}
                        {m.isActive && m.emailState && (
                          <div style={{ color: EMAIL_STATE_COLORS[m.emailState] }}>
                            {EMAIL_STATE_LABELS[m.emailState]}
                          </div>
                        )}
                        {m.sameJudge && (
                          <div style={{ color: "#b45309" }}>
                            {sameJudgeText(m.sameJudge, m.isActive)}
                          </div>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      {m.isActive &&
                        !m.needsNewInvite &&
                        (m.emailState === "failed" || m.emailState === "unknown") && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              m.emailState === "failed"
                                ? resendInvite(m)
                                : setConfirmAction({ kind: "resend_invite", member: m })
                            }
                            className="cta-btn danger sm"
                          >
                            Send Email Again
                          </button>
                        )}
                      {m.inviteToken && !m.acceptedAt && (
                        <button
                          type="button"
                          onClick={() => copyInviteLink(m)}
                          className="cta-btn ghost sm"
                        >
                          {copiedInviteId === m.id ? (
                            <>
                              <Check size={12} /> Copied!
                            </>
                          ) : (
                            <>
                              <Copy size={12} /> Copy Invite Link
                            </>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          m.isActive && m.role === "admin"
                            ? askAboutPanelist("deactivate_admin", m)
                            : togglePanelistActive(m)
                        }
                        className="cta-btn ghost sm"
                      >
                        {m.isActive ? "Deactivate" : "Reactivate"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Remove ${m.displayName || m.invitedEmail}`}
                        onClick={() => askAboutPanelist("remove_panelist", m)}
                        className="cta-btn danger sm"
                      >
                        <Trash2 size={12} /> Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="portal-card" style={{ display: "grid", gap: 12 }}>
            <h2 className="font-display" style={{ fontSize: 30, color: "var(--navy)", margin: 0 }}>
              Round 1 Screening Leaderboard
            </h2>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
                <thead>
                  <tr style={{ borderBottom: "2px solid var(--navy)", textAlign: "left", fontFamily: "var(--narrow)", textTransform: "uppercase", fontSize: 12, color: "var(--ink-3)" }}>
                    <th style={{ padding: "8px" }}>Rank</th>
                    <th style={{ padding: "8px" }}>Business</th>
                    <th style={{ padding: "8px" }}>Reviews</th>
                    <th style={{ padding: "8px" }}>Avg / 50</th>
                    <th style={{ padding: "8px" }}>Flags</th>
                    <th style={{ padding: "8px" }}>Status</th>
                    <th style={{ padding: "8px" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {leaderboard.map((row) => (
                    <tr key={row.id} style={{ borderBottom: "1px solid var(--rule)" }}>
                      <td style={{ padding: "10px 8px", fontWeight: 800 }}>#{row.rank}</td>
                      <td style={{ padding: "10px 8px" }}>
                        <strong>{row.businessName}</strong>
                        <div style={{ fontSize: 12, color: "var(--ink-3)" }}>{row.leadName} · {row.college}</div>
                      </td>
                      <td style={{ padding: "10px 8px" }}>
                        {row.reviewCount}/{row.assignedCount}
                        <div style={{ fontSize: 11, color: "var(--ink-3)" }}>
                          {row.submittedScores.map((s) => `${s.totalScore}`).join(", ")}
                        </div>
                      </td>
                      <td style={{ padding: "10px 8px", fontWeight: 800, fontSize: 18, color: "var(--navy)" }}>
                        {showAverage(row.averageScore)}
                      </td>
                      <td style={{ padding: "10px 8px" }}>
                        {row.discrepancyFlag && <span className="portal-badge red">Spread {row.spread}</span>}
                        {row.multiEntryConflict && (
                          <span className="portal-badge amber" style={{ marginLeft: 4 }}>Multi-entry</span>
                        )}
                      </td>
                      <td style={{ padding: "10px 8px" }}>
                        <span className={row.status === "finalist" ? "portal-badge green" : row.status === "alternate" ? "portal-badge amber" : "portal-badge"}>
                          {row.status === "alternate" && row.alternateOrder
                            ? `alternate #${row.alternateOrder}`
                            : row.status}
                        </span>
                        {row.emailState && (
                          <div style={{ fontSize: 12, marginTop: 4, color: EMAIL_STATE_COLORS[row.emailState] }}>
                            {EMAIL_STATE_LABELS[row.emailState]}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "10px 8px" }}>
                        {row.status === "withdrawn" ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmAction({ kind: "restore", app: row })}
                            className="cta-btn ghost sm"
                          >
                            Restore
                          </button>
                        ) : (
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {(row.emailState === "failed" || row.emailState === "unknown") && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                row.emailState === "failed"
                                  ? resendEmail(row)
                                  : setConfirmAction({ kind: "resend_email", app: row })
                              }
                              className="cta-btn danger sm"
                            >
                              Send Email Again
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setAppStatus(row.id, "finalist", true)}
                            className="cta-btn sm"
                          >
                            Promote Finalist
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setAppStatus(
                                row.id,
                                "alternate",
                                true,
                                row.alternateOrder ?? nextAlternateOrder(orderedAlternates)
                              )
                            }
                            className="cta-btn ghost sm"
                          >
                            Alt
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setAppStatus(row.id, "not_selected", true)}
                            className="cta-btn ghost sm"
                          >
                            Not Selected
                          </button>
                        </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Finalist Pitch Order & Ordered Alternates Management */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, alignItems: "start" }}>
            <div className="portal-card" style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <h3 className="font-display" style={{ fontSize: 26, color: "var(--navy)", margin: 0 }}>
                  Finalist Pitch Order ({orderedFinalists.length})
                </h3>
                {orderedFinalists.length > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={savePitchOrder}
                    className="cta-btn sm"
                  >
                    Save Pitch Order
                  </button>
                )}
              </div>
              {orderedFinalists.length === 0 ? (
                <p style={{ margin: 0, fontSize: 14, color: "var(--ink-3)" }}>
                  Promote finalists above to arrange their live stage pitch order.
                </p>
              ) : (
                <div style={{ display: "grid", gap: 8 }}>
                  {orderedFinalists.map((f, idx) => (
                    <div
                      key={f.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                        padding: "8px 12px",
                        border: "1px solid var(--rule)",
                        background: "var(--bone)",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span className="portal-badge green">#{idx + 1}</span>
                        <div>
                          <strong style={{ color: "var(--navy)" }}>{f.businessName}</strong>
                          <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
                            {f.leadName} · {f.college}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button
                          type="button"
                          disabled={idx === 0}
                          aria-label={`Move ${f.businessName} up`}
                          onClick={() =>
                            setPitchOrderIds((ids) => reorderPitchOrder(ids, idx, "up"))
                          }
                          className="cta-btn ghost sm"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === orderedFinalists.length - 1}
                          aria-label={`Move ${f.businessName} down`}
                          onClick={() =>
                            setPitchOrderIds((ids) => reorderPitchOrder(ids, idx, "down"))
                          }
                          className="cta-btn ghost sm"
                        >
                          <ArrowDown size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="portal-card-bone" style={{ display: "grid", gap: 12 }}>
              <h3 className="font-display" style={{ fontSize: 26, color: "var(--navy)", margin: 0 }}>
                Ordered Alternates ({orderedAlternates.length})
              </h3>
              {orderedAlternates.length === 0 ? (
                <p style={{ margin: 0, fontSize: 14, color: "var(--ink-3)" }}>
                  Mark entries as <strong>Alt</strong> on the leaderboard to build your standby waitlist.
                </p>
              ) : (
                <div style={{ display: "grid", gap: 8 }}>
                  {orderedAlternates.map((alt) => (
                    <div
                      key={alt.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                        flexWrap: "wrap",
                        padding: "10px 12px",
                        border: "1px solid var(--rule)",
                        background: "#fff",
                      }}
                    >
                      <div>
                        <strong style={{ color: "var(--navy)" }}>{alt.businessName}</strong>
                        <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
                          {alt.leadName} · {alt.college}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                        <label style={{ fontSize: 12, color: "var(--ink-3)" }}>Order #</label>
                        <input
                          type="number"
                          min={1}
                          className="portal-input"
                          style={{ width: 64, padding: "6px 8px" }}
                          value={altOrderDrafts[alt.id] ?? ""}
                          onChange={(e) =>
                            setAltOrderDrafts((prev) => ({
                              ...prev,
                              [alt.id]: e.target.value,
                            }))
                          }
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const num = Number(altOrderDrafts[alt.id]);
                            setAppStatus(
                              alt.id,
                              "alternate",
                              false,
                              Number.isInteger(num) && num >= 1 ? num : null
                            );
                          }}
                          className="cta-btn ghost sm"
                        >
                          Save #
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            setConfirmAction({ kind: "promote_alternate", app: alt })
                          }
                          className="cta-btn sm"
                        >
                          Promote Alternate
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: DELIBERATION & RESULTS */}
      {tab === "deliberation" && (
        <div style={{ display: "grid", gap: 22 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div className="mono-tag">Round 2 Scores Only · Screening Isolated</div>
            <button type="button" onClick={() => loadData("deliberation")} className="cta-btn ghost sm">
              <RefreshCw size={14} /> Refresh Live Scores
            </button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1.4fr 0.8fr", gap: 20, alignItems: "start" }}>
            <div className="portal-card">
              <h2 className="font-display" style={{ fontSize: 30, color: "var(--navy)", margin: "0 0 12px" }}>
                Live Final Judge Leaderboard
              </h2>
              {deliberation && <SameJudgeNotice judges={deliberation.judges} />}
              {!deliberation || deliberation.leaderboard.length === 0 ? (
                <p style={{ color: "var(--ink-3)" }}>Promote finalists first to see the live deliberation matrix.</p>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
                    <thead>
                      <tr style={{ borderBottom: "2px solid var(--navy)", textAlign: "left", fontFamily: "var(--narrow)", textTransform: "uppercase", fontSize: 12, color: "var(--ink-3)" }}>
                        <th style={{ padding: 8 }}>Rank</th>
                        <th style={{ padding: 8 }}>Finalist</th>
                        {deliberation.judges.map((j) => (
                          <th key={j.userId} style={{ padding: 8 }}>
                            {j.name.split(" ")[0]}
                            {j.removed && (
                              <div>
                                <span className="portal-badge amber" title={`${j.name} is no longer an active judge. The scores they submitted still count.`}>
                                  Removed judge
                                </span>
                              </div>
                            )}
                          </th>
                        ))}
                        <th style={{ padding: 8 }}>Avg / 50</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deliberation.leaderboard.map((row) => (
                        <tr key={row.applicationId} style={{ borderBottom: "1px solid var(--rule)" }}>
                          <td style={{ padding: 8, fontWeight: 800 }}>
                            #{row.rank} {row.isTie && <span className="portal-badge amber">Tie</span>}
                          </td>
                          <td style={{ padding: 8, fontWeight: 700, color: "var(--navy)" }}>{row.businessName}</td>
                          {row.judgeScores.map((js) => (
                            <td key={js.judgeUserId} style={{ padding: 8 }}>
                              {js.submitted ? (
                                <strong style={{ color: "var(--green-deep)" }}>{js.totalScore}</strong>
                              ) : js.isDraft ? (
                                <span style={{ color: "#d97706" }}>{js.totalScore} (draft)</span>
                              ) : js.recusalReason ? (
                                <span className="portal-badge" title={js.recusalReason}>
                                  {js.recusedAsScreener ? "Recused in screening" : "Recused"}
                                </span>
                              ) : (
                                <span style={{ color: "var(--ink-3)" }}>—</span>
                              )}
                            </td>
                          ))}
                          <td style={{ padding: 8, fontWeight: 800, fontSize: 18 }}>
                            {showAverage(row.averageScore)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="portal-card-bone">
              <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: "0 0 8px" }}>
                People&apos;s Choice Tally
              </h2>
              <div style={{ fontSize: 13, color: "var(--ink-3)", marginBottom: 12 }}>
                Total audience votes: <strong>{deliberation?.peoplesChoice.totalVotes ?? 0}</strong> (separate from judge scores)
              </div>
              <div style={{ display: "grid", gap: 8 }}>
                {deliberation?.peoplesChoice.rows.map((r) => (
                  <div key={r.applicationId} style={{ border: "1px solid var(--rule)", background: r.isLeader ? "var(--sage-soft)" : "#fff", padding: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 14 }}>
                      <span>{r.businessName}</span>
                      <span>{r.votes} ({r.percentage}%)</span>
                    </div>
                    <div style={{ height: 6, background: "var(--bone)", marginTop: 6 }}>
                      <div style={{ height: 100, maxHeight: "100%", width: `${r.percentage}%`, background: "var(--green)" }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {deliberation && deliberation.leaderboard.length > 0 && (
            <div className="portal-card" style={{ borderColor: "var(--green)" }}>
              <h2 className="font-display" style={{ fontSize: 30, color: "var(--navy)", margin: "0 0 14px", display: "flex", alignItems: "center", gap: 10 }}>
                <Trophy size={24} color="var(--green)" /> Assign Official Winners &amp; Publish
              </h2>
              <MissingScoresNotice missing={deliberation.missingScores} judges={deliberation.judges.length} />
              <RemovedScoresNotice removed={deliberation.removedScores} />
              <UncountedScoresNotice uncounted={deliberation.uncountedScores} />
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, marginBottom: 16 }}>
                {AWARDS.map((award) => (
                  <div key={award}>
                    <label className="portal-label" htmlFor={`award-${award}`}>{AWARD_LABELS[award]}</label>
                    <select
                      id={`award-${award}`}
                      className="portal-select"
                      value={winners?.[award] ?? ""}
                      onChange={(e) => {
                        const id = e.target.value;
                        setAwardPicks((p) => pickWinner(p, deliberation.cycle.id, award, id));
                      }}
                    >
                      <option value="">Select...</option>
                      {deliberation.leaderboard.map((r) => (
                        <option key={r.applicationId} value={r.applicationId}>{r.businessName}</option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              {pcStatus && (
                <p role="status" style={{ margin: "0 0 16px", fontSize: 14, color: pcStatus.warn ? "#b45309" : "var(--ink-2)" }}>
                  <strong>People&apos;s Choice:</strong> {pcStatus.text} You choose the winner; the count is a guide.
                </p>
              )}
              <div style={{ display: "flex", gap: 10 }}>
                <button type="button" disabled={busy} onClick={() => publishResults(false)} className="cta-btn ghost">
                  Save Draft Awards
                </button>
                <button type="button" disabled={busy} onClick={reviewResults} className="cta-btn">
                  Publish Results to Homepage →
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: SETTINGS & LOGS */}
      {tab === "settings" && (
        <div style={{ display: "grid", gridTemplateColumns: "0.9fr 1.3fr", gap: 22, alignItems: "start" }}>
          <form onSubmit={saveTenantSettings} className="portal-card" style={{ display: "grid", gap: 14 }}>
            <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}>
              Tenant Settings
            </h2>
            <div>
              <label className="portal-label">Handle (read-only)</label>
              <input className="portal-input" value={`/${tenant.slug}`} disabled />
            </div>
            <div>
              <label className="portal-label">
                Custom Domain{canEditDomain ? "" : " (set by a platform super-admin)"}
              </label>
              <input className="portal-input" disabled={!canEditDomain} value={customDomain} onChange={(e) => setCustomDomain(e.target.value)} placeholder="www.4cdpitch.com" />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div>
                <label className="portal-label">Primary Color</label>
                <input type="color" className="portal-input" style={{ height: 42, padding: 4 }} value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} />
              </div>
              <div>
                <label className="portal-label">Secondary Color</label>
                <input type="color" className="portal-input" style={{ height: 42, padding: 4 }} value={secondaryColor} onChange={(e) => setSecondaryColor(e.target.value)} />
              </div>
            </div>
            <button type="submit" disabled={busy} className="cta-btn">
              Save Settings
            </button>
          </form>

          <div className="portal-card-bone" style={{ display: "grid", gap: 12 }}>
            <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}>
              Recent Messages
            </h2>
            {logs.length === 0 ? (
              <p style={{ fontSize: 14, color: "var(--ink-3)" }}>No messages recorded yet.</p>
            ) : (
              <div style={{ display: "grid", gap: 10, maxHeight: 500, overflowY: "auto" }}>
                {logs.map((l) => (
                  <div key={l.id} style={{ background: "#fff", border: "1px solid var(--rule)", padding: 12, fontSize: 13 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, marginBottom: 4 }}>
                      <span className={l.channel === "sms" ? "portal-badge amber" : "portal-badge navy"}>
                        {l.channel} · {l.provider} · {l.status}
                      </span>
                      <span style={{ color: "var(--ink-3)", fontSize: 11 }}>
                        {new Date(l.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <div><strong>To:</strong> {l.recipient}</div>
                    {l.subject && <div><strong>Subject:</strong> {l.subject}</div>}
                    <pre style={{ margin: "6px 0 0", whiteSpace: "pre-wrap", fontFamily: "inherit", color: "var(--ink-2)" }}>
                      {l.body}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Application Detail Drawer */}
      {inspectAppId && (
        <AdminApplicationDrawer
          tenantSlug={tenant.slug}
          applicationId={inspectAppId}
          onClose={() => setInspectAppId(null)}
          onOverrideUpdated={(appId, deadlineOverrideUntil) => {
            setApps((prev) =>
              prev.map((a) =>
                a.id === appId ? { ...a, deadlineOverrideUntil } : a
              )
            );
          }}
        />
      )}

      {/* Confirmation dialog for the actions in confirmAction */}
      {confirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 120,
            background: "rgba(14, 29, 44, 0.65)",
            display: "grid",
            placeItems: "center",
            padding: 20,
          }}
        >
          <div className="portal-card" style={{ maxWidth: 460, width: "100%", display: "grid", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, color: "#991b1b" }}>
              <AlertTriangle size={22} />
              <h2 className="font-display" style={{ fontSize: 28, margin: 0, color: "var(--navy)" }}>
                {DIALOG[confirmAction.kind].title}
              </h2>
            </div>
            <div style={{ margin: 0, fontSize: 15, color: "var(--ink-2)" }}>
              {confirmAction.kind === "publish_results" ? (
                <>
                  {deliberation && (
                    <>
                      <MissingScoresNotice missing={deliberation.missingScores} judges={deliberation.judges.length} />
                      <RemovedScoresNotice removed={deliberation.removedScores} />
                      <UncountedScoresNotice uncounted={deliberation.uncountedScores} />
                    </>
                  )}
                  These winners go live on the homepage:
                  <ul style={{ margin: "10px 0", paddingLeft: 20 }}>
                    {deliberation &&
                      reviewWinners(deliberation, awardPicks).map((line) => (
                        <li key={line.award}>
                          <strong>{line.label}:</strong> {line.team ?? "No winner"}
                          {line.notice && (
                            <div style={{ color: "#b45309" }}>{line.notice}</div>
                          )}
                        </li>
                      ))}
                  </ul>
                  {doubleWinner && (
                    <p role="alert" style={{ margin: "0 0 10px", color: "#991b1b" }}>
                      {doubleWinner} is chosen for more than one place. Cancel and change one.
                    </p>
                  )}
                  Audience votes:
                  <ul style={{ margin: "10px 0", paddingLeft: 20 }}>
                    {deliberation?.peoplesChoice.rows.map((r) => (
                      <li key={r.applicationId}>
                        {r.businessName}: {r.votes} ({r.percentage}%)
                      </li>
                    ))}
                  </ul>
                  {pcStatus?.text}
                </>
              ) : confirmAction.kind === "remove_panelist" ? (
                <>
                  Remove{" "}
                  <strong>
                    {confirmAction.member.displayName || confirmAction.member.invitedEmail}
                  </strong>{" "}
                  ({confirmAction.member.role}) from this cycle&apos;s roster?
                  {confirmAction.member.role === "judge" &&
                    (confirmAction.member.sameJudge?.others.some((o) => o.isActive) ? (
                      <> They stay a judge, with the same scores, through the other entry of
                      their account.</>
                    ) : (
                      <> Scores they submitted still count and are marked as from a removed
                      judge. Their drafts do not count.</>
                    ))}
                  {confirmAction.member.role === "admin" && (
                    <InvitesToCancel invites={confirmAction.member.pendingInvites} year={cycle.year} />
                  )}
                </>
              ) : confirmAction.kind === "deactivate_admin" ? (
                <>
                  <strong>
                    {confirmAction.member.displayName || confirmAction.member.invitedEmail}
                  </strong>{" "}
                  loses admin access to this school. <strong>Reactivate</strong> gives it back,
                  but does not bring back cancelled invites.
                  <InvitesToCancel invites={confirmAction.member.pendingInvites} year={cycle.year} />
                </>
              ) : confirmAction.kind === "restore" ? (
                <>
                  <strong>{confirmAction.app.businessName}</strong> goes back to under
                  review, or to a draft if it was never submitted. It does not become a
                  finalist or alternate again, and no email is sent. You can promote it
                  afterwards.
                  <ul style={{ margin: "10px 0 0", paddingLeft: 20 }}>
                    <li>
                      Removed: its finalist or alternate place, pitch order, attendance
                      confirmation and any award.
                    </li>
                    <li>
                      Judge scores go back to drafts. Each judge must submit again for
                      them to count.
                    </li>
                    <li>Kept: screening scores, decks, video link and audience votes.</li>
                    <li>
                      If promoted again, the team must confirm again. It can&apos;t do
                      that once the live final begins.
                    </li>
                  </ul>
                </>
              ) : confirmAction.kind === "resend_email" ? (
                <>
                  The last email to <strong>{confirmAction.app.businessName}</strong> may
                  already have arrived. Check with {confirmAction.app.leadName} at{" "}
                  {confirmAction.app.leadEmail} first. Send it again?
                </>
              ) : confirmAction.kind === "resend_invite" ? (
                <>
                  The last email to <strong>{confirmAction.member.invitedEmail}</strong> may
                  already have arrived. Ask them first. Send it again?
                </>
              ) : (
                <>
                  Promote <strong>{confirmAction.app.businessName}</strong> from
                  the standby waitlist to Finalist? This immediately notifies the
                  lead applicant by email.
                </>
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmAction(null)}
                className="cta-btn ghost sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  busy || (confirmAction.kind === "publish_results" && Boolean(doubleWinner))
                }
                onClick={runConfirmed}
                className={
                  confirmAction.kind === "remove_panelist" || confirmAction.kind === "deactivate_admin"
                    ? "cta-btn danger sm"
                    : "cta-btn sm"
                }
              >
                {busy ? "Working..." : DIALOG[confirmAction.kind].confirm}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
