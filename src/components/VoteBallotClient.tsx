"use client";

import { useState } from "react";
import { CheckCircle2, Heart } from "lucide-react";

interface VoteFinalist {
  id: string;
  businessName: string;
  summary: string;
  college: string;
  pitchOrder: number;
  founders: string;
}

export function VoteBallotClient({
  tenantSlug,
  tenantName,
  cycleYear,
  open,
  finalists,
  initialVotedId,
}: {
  tenantSlug: string;
  tenantName: string;
  cycleYear: number;
  open: boolean;
  finalists: VoteFinalist[];
  initialVotedId: string | null;
}) {
  const [votedId, setVotedId] = useState<string | null>(initialVotedId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function castVote(appId: string) {
    setBusyId(appId);
    setError(null);
    const res = await fetch(`/api/tenants/${tenantSlug}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ applicationId: appId }),
    });
    const data = await res.json();
    setBusyId(null);
    if (!res.ok) {
      if (data.votedApplicationId) setVotedId(data.votedApplicationId);
      setError(data.error || "Could not record vote.");
      return;
    }
    setVotedId(data.votedApplicationId);
  }

  return (
    <main style={{ maxWidth: 780, margin: "36px auto 72px", padding: "0 18px", display: "grid", gap: 22 }}>
      <div style={{ textAlign: "center" }}>
        <div className="mono-tag">{tenantName} · {cycleYear}</div>
        <h1 className="font-display" style={{ fontSize: 52, lineHeight: 0.94, color: "var(--navy)", margin: "6px 0 10px" }}>
          People&apos;s Choice Vote
        </h1>
        <p style={{ color: "var(--ink-2)", margin: 0 }}>
          Cast one live audience vote for your favorite pitch. Separate from the judges&apos; rubric.
        </p>
      </div>

      {!open ? (
        <div className="portal-card-bone" style={{ textAlign: "center", padding: 48 }}>
          <h2 className="font-display" style={{ fontSize: 32, color: "var(--navy)", margin: "0 0 8px" }}>
            Voting is currently closed
          </h2>
          <p style={{ color: "var(--ink-2)", margin: 0 }}>
            Check back during the live final pitches when the organizer opens the ballot!
          </p>
        </div>
      ) : (
        <>
          {votedId && (
            <div
              style={{
                background: "var(--sage-soft)",
                border: "2px solid var(--green)",
                padding: 16,
                display: "flex",
                alignItems: "center",
                gap: 10,
                color: "var(--green-deep)",
                fontWeight: 700,
              }}
            >
              <CheckCircle2 size={22} />
              Thanks! Your vote has been recorded.
            </div>
          )}

          {error && (
            <div style={{ background: "#fee2e2", border: "1px solid #dc2626", color: "#991b1b", padding: 12, fontSize: 14 }}>
              {error}
            </div>
          )}

          <div style={{ display: "grid", gap: 14 }}>
            {finalists.map((f) => {
              const isMine = votedId === f.id;
              return (
                <div
                  key={f.id}
                  className="portal-card"
                  style={{
                    borderColor: isMine ? "var(--green)" : "var(--navy)",
                    background: isMine ? "var(--sage-soft)" : "#fff",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 16,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <div className="mono-tag">Pitch #{f.pitchOrder} · {f.college}</div>
                    <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: "4px 0" }}>
                      {f.businessName}
                    </h2>
                    <p style={{ fontSize: 14, color: "var(--ink-2)", margin: 0 }}>{f.summary}</p>
                    {f.founders && (
                      <div style={{ fontSize: 12, color: "var(--green-deep)", fontWeight: 700, marginTop: 6 }}>
                        {f.founders}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(votedId) || busyId === f.id}
                    onClick={() => castVote(f.id)}
                    className={isMine ? "cta-btn" : "cta-btn ghost"}
                  >
                    <Heart size={16} fill={isMine ? "currentColor" : "none"} />
                    {isMine ? "Voted!" : busyId === f.id ? "Voting..." : "Vote"}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </main>
  );
}
