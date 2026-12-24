"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, RefreshCw, Shuffle, Trophy } from "lucide-react";
import { formatPhoneDisplay } from "@/lib/domain/phone";

type TabKey = "overview" | "applications" | "screening" | "deliberation" | "settings";

interface CycleData {
  id: string;
  slug: string;
  year: number;
  title: string;
  phase: string;
  venue: string;
  finalDateLabel: string;
  maxSlides: number;
  maxFinalists: number;
  peoplesChoiceOpen: boolean;
  resultsPublished: boolean;
}

interface TenantData {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  customDomain: string | null;
  requirePhoneVerification: boolean;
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
  leadName: string;
  leadEmail: string;
  leadPhone: string | null;
  leadPhoneVerified: boolean;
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
  reviewCount: number;
  assignedCount: number;
  averageScore: number | null;
  spread: number;
  discrepancyFlag: boolean;
  multiEntryConflict: boolean;
  submittedScores: { screenerName: string; totalScore: number }[];
}

interface DeliberationData {
  judges: { userId: string; name: string }[];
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
    }[];
  }[];
  peoplesChoice: {
    totalVotes: number;
    rows: {
      applicationId: string;
      businessName: string;
      votes: number;
      percentage: number;
      isLeader: boolean;
    }[];
  };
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

export function AdminConsoleClient({
  tenant: initialTenant,
  activeCycle: initialCycle,
  allCycles,
}: {
  tenant: TenantData;
  activeCycle: CycleData;
  allCycles: CycleData[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>("overview");
  const [tenant, setTenant] = useState(initialTenant);
  const [cycle, setCycle] = useState(initialCycle);
  const [apps, setApps] = useState<AppRow[]>([]);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);
  const [deliberation, setDeliberation] = useState<DeliberationData | null>(null);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Invite form
  const [invEmail, setInvEmail] = useState("");
  const [invName, setInvName] = useState("");
  const [invRole, setInvRole] = useState<"screener" | "judge" | "admin">("screener");
  const [invStandIn, setInvStandIn] = useState(false);

  // Award selections
  const [firstId, setFirstId] = useState("");
  const [secondId, setSecondId] = useState("");
  const [thirdId, setThirdId] = useState("");
  const [pcId, setPcId] = useState("");

  // Settings form
  const [primaryColor, setPrimaryColor] = useState(tenant.theme.primary);
  const [secondaryColor, setSecondaryColor] = useState(tenant.theme.secondary);
  const [customDomain, setCustomDomain] = useState(tenant.customDomain || "");
  const [reqPhone, setReqPhone] = useState(tenant.requirePhoneVerification);

  // New cycle form
  const [newYear, setNewYear] = useState(String(cycle.year + 1));
  const [newTitle, setNewTitle] = useState(tenant.name);

  const loadData = useCallback(async (targetTab: TabKey) => {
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
        setLeaderboard(d.leaderboard || []);
      }
    } else if (targetTab === "deliberation") {
      const r = await fetch(`/api/tenants/${tenant.slug}/admin/deliberation`);
      if (r.ok) {
        const d = await r.json();
        setDeliberation(d);
        if (d.leaderboard?.length > 0 && !firstId) {
          const w1 = d.leaderboard.find((x: { awardRank: string | null }) => x.awardRank === "1st");
          const w2 = d.leaderboard.find((x: { awardRank: string | null }) => x.awardRank === "2nd");
          const w3 = d.leaderboard.find((x: { awardRank: string | null }) => x.awardRank === "3rd");
          if (w1) setFirstId(w1.applicationId);
          if (w2) setSecondId(w2.applicationId);
          if (w3) setThirdId(w3.applicationId);
        }
        if (d.peoplesChoice?.rows?.length > 0 && !pcId) {
          const leader = d.peoplesChoice.rows.find((x: { isLeader: boolean }) => x.isLeader);
          if (leader) setPcId(leader.applicationId);
        }
      }
    } else if (targetTab === "settings") {
      const r = await fetch(`/api/tenants/${tenant.slug}/admin/messages`);
      if (r.ok) {
        const d = await r.json();
        setLogs(d.logs || []);
      }
    }
  }, [tenant.slug, firstId, pcId]);

  useEffect(() => {
    loadData(tab);
  }, [tab, loadData]);

  async function patchCycle(updates: Record<string, unknown>, message: string) {
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/cycles`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cycleId: cycle.id, ...updates }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setError(d.error || "Update failed.");
      return;
    }
    setCycle(d.cycle);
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
    setNotice(`Invited ${d.member.invitedEmail} as ${d.member.role}.`);
    loadData("screening");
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
    notify = false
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
        notify,
      }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setError(d.error || "Status update failed.");
      return;
    }
    setNotice(`Updated status to ${status}${notify ? " (email sent)" : ""}.`);
    loadData("screening");
  }

  async function publishResults(publish: boolean) {
    setBusy(true);
    setNotice(null);
    setError(null);
    const r = await fetch(`/api/tenants/${tenant.slug}/admin/results`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        firstPlaceId: firstId || null,
        secondPlaceId: secondId || null,
        thirdPlaceId: thirdId || null,
        peoplesChoiceId: pcId || null,
        publish,
      }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setError(d.error || "Could not save results.");
      return;
    }
    setCycle((c) => ({
      ...c,
      resultsPublished: publish,
      phase: publish ? "completed" : c.phase,
    }));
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
        customDomain: customDomain.trim() || null,
        requirePhoneVerification: reqPhone,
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
        title: newTitle,
        makeActive: false,
      }),
    });
    const d = await r.json();
    setBusy(false);
    if (!r.ok) {
      setError(d.error || "Could not create cycle.");
      return;
    }
    setNotice(`Created ${y} cycle draft.`);
    router.refresh();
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
        <div style={{ background: "#fee2e2", border: "2px solid #dc2626", color: "#991b1b", padding: 12, fontSize: 14 }}>
          {error}
        </div>
      )}
      {notice && (
        <div style={{ background: "var(--sage-soft)", border: "2px solid var(--green)", color: "var(--green-deep)", padding: 12, fontSize: 14, fontWeight: 700 }}>
          {notice}
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {tab === "overview" && (
        <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr", gap: 22, alignItems: "start" }}>
          <div className="portal-card" style={{ display: "grid", gap: 18 }}>
            <h2 className="font-display" style={{ fontSize: 30, color: "var(--navy)", margin: 0 }}>
              Active Cycle Controls ({cycle.year})
            </h2>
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
            <div style={{ borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
              <div className="portal-label">All Cycles ({allCycles.length})</div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {allCycles.map((c) => (
                  <span key={c.id} className={c.id === cycle.id ? "portal-badge green" : "portal-badge"}>
                    {c.year} · {c.phase}
                    {c.resultsPublished ? " (published)" : ""}
                  </span>
                ))}
              </div>
            </div>

            <form onSubmit={createNewCycle} style={{ borderTop: "1px solid var(--rule)", paddingTop: 14, display: "grid", gridTemplateColumns: "100px 1fr auto", gap: 10, alignItems: "end" }}>
              <div>
                <label className="portal-label">New Year</label>
                <input className="portal-input" type="number" value={newYear} onChange={(e) => setNewYear(e.target.value)} required />
              </div>
              <div>
                <label className="portal-label">Cycle Title</label>
                <input className="portal-input" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} required />
              </div>
              <button type="submit" disabled={busy} className="cta-btn sm">
                Create Cycle
              </button>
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
                  <th style={{ padding: "10px 8px" }}>Verified Phone</th>
                  <th style={{ padding: "10px 8px" }}>College</th>
                  <th style={{ padding: "10px 8px" }}>Deck</th>
                  <th style={{ padding: "10px 8px" }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredApps.map((a) => (
                  <tr key={a.id} style={{ borderBottom: "1px solid var(--rule)" }}>
                    <td style={{ padding: "10px 8px" }}>
                      <div style={{ fontWeight: 700, color: "var(--navy)" }}>{a.businessName}</div>
                      <div style={{ fontSize: 12, color: "var(--ink-3)" }}>{a.members.length} member(s)</div>
                    </td>
                    <td style={{ padding: "10px 8px" }}>
                      <div>{a.leadName}</div>
                      <div style={{ fontSize: 12, color: "var(--ink-3)" }}>{a.leadEmail}</div>
                    </td>
                    <td style={{ padding: "10px 8px" }}>
                      <div>{formatPhoneDisplay(a.leadPhone) || "—"}</div>
                      <span className={a.leadPhoneVerified ? "portal-badge green" : "portal-badge amber"}>
                        {a.leadPhoneVerified ? "OTP Verified" : "Unverified"}
                      </span>
                    </td>
                    <td style={{ padding: "10px 8px" }}>{a.college}</td>
                    <td style={{ padding: "10px 8px" }}>
                      {a.initialDeckUrl ? (
                        <a href={a.initialDeckUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--green)", fontWeight: 700 }}>
                          {a.initialDeckSlideCount ?? "?"} slides
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td style={{ padding: "10px 8px" }}>
                      <span className={a.status === "finalist" ? "portal-badge green" : "portal-badge"}>
                        {a.status}
                      </span>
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
                  <div key={m.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: 10, border: "1px solid var(--rule)", fontSize: 14 }}>
                    <div>
                      <strong>{m.displayName || m.invitedEmail}</strong>{" "}
                      <span className="portal-badge">{m.role}</span>
                      {m.isStandIn && <span className="portal-badge amber" style={{ marginLeft: 4 }}>Stand-in</span>}
                      <div style={{ fontSize: 12, color: "var(--ink-3)" }}>{m.invitedEmail}</div>
                    </div>
                    <span className={m.acceptedAt ? "portal-badge green" : "portal-badge amber"}>
                      {m.acceptedAt ? "Ready" : "Pending"}
                    </span>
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
                        {row.averageScore !== null ? row.averageScore.toFixed(1) : "—"}
                      </td>
                      <td style={{ padding: "10px 8px" }}>
                        {row.discrepancyFlag && <span className="portal-badge red">Spread {row.spread}</span>}
                        {row.multiEntryConflict && (
                          <span className="portal-badge amber" style={{ marginLeft: 4 }}>Multi-entry</span>
                        )}
                      </td>
                      <td style={{ padding: "10px 8px" }}>
                        <span className={row.status === "finalist" ? "portal-badge green" : "portal-badge"}>
                          {row.status}
                        </span>
                      </td>
                      <td style={{ padding: "10px 8px" }}>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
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
                            onClick={() => setAppStatus(row.id, "alternate", true)}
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
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
                          <th key={j.userId} style={{ padding: 8 }}>{j.name.split(" ")[0]}</th>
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
                              ) : (
                                <span style={{ color: "var(--ink-3)" }}>—</span>
                              )}
                            </td>
                          ))}
                          <td style={{ padding: 8, fontWeight: 800, fontSize: 18 }}>
                            {row.averageScore !== null ? row.averageScore.toFixed(1) : "—"}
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
                      <div style={{ height: "100%", width: `${r.percentage}%`, background: "var(--green)" }} />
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
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, marginBottom: 16 }}>
                <div>
                  <label className="portal-label">1st Place ($1,000)</label>
                  <select className="portal-select" value={firstId} onChange={(e) => setFirstId(e.target.value)}>
                    <option value="">Select...</option>
                    {deliberation.leaderboard.map((r) => (
                      <option key={r.applicationId} value={r.applicationId}>{r.businessName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="portal-label">2nd Place ($500)</label>
                  <select className="portal-select" value={secondId} onChange={(e) => setSecondId(e.target.value)}>
                    <option value="">Select...</option>
                    {deliberation.leaderboard.map((r) => (
                      <option key={r.applicationId} value={r.applicationId}>{r.businessName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="portal-label">3rd Place ($250)</label>
                  <select className="portal-select" value={thirdId} onChange={(e) => setThirdId(e.target.value)}>
                    <option value="">Select...</option>
                    {deliberation.leaderboard.map((r) => (
                      <option key={r.applicationId} value={r.applicationId}>{r.businessName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="portal-label">People&apos;s Choice ($50)</label>
                  <select className="portal-select" value={pcId} onChange={(e) => setPcId(e.target.value)}>
                    <option value="">Select...</option>
                    {deliberation.leaderboard.map((r) => (
                      <option key={r.applicationId} value={r.applicationId}>{r.businessName}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div style={{ display: "flex", gap: 10 }}>
                <button type="button" disabled={busy} onClick={() => publishResults(false)} className="cta-btn ghost">
                  Save Draft Awards
                </button>
                <button type="button" disabled={busy} onClick={() => publishResults(true)} className="cta-btn">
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
              <label className="portal-label">Custom Domain</label>
              <input className="portal-input" value={customDomain} onChange={(e) => setCustomDomain(e.target.value)} placeholder="www.4cdpitch.com" />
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
            <label style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 14 }}>
              <input type="checkbox" checked={reqPhone} onChange={(e) => setReqPhone(e.target.checked)} />
              Require SMS OTP phone verification before applying
            </label>
            <button type="submit" disabled={busy} className="cta-btn">
              Save Settings
            </button>
          </form>

          <div className="portal-card-bone" style={{ display: "grid", gap: 12 }}>
            <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}>
              Recent Emails &amp; SMS OTP Logs
            </h2>
            {logs.length === 0 ? (
              <p style={{ fontSize: 14, color: "var(--ink-3)" }}>No emails or SMS messages recorded yet.</p>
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
    </main>
  );
}
