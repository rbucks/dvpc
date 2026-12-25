"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, ShieldAlert } from "lucide-react";
import { RecusalWarning } from "@/components/RecusalWarning";
import type { RubricCriterion } from "@/lib/domain/rubric";

interface ScreeningItem {
  assignmentId: string;
  status: "assigned" | "recused";
  recusalReason: string | null;
  application: {
    id: string;
    businessName: string;
    summary: string;
    ideaDescription: string;
    rationale: string;
    college: string;
    enrollmentType: string;
    initialDeckUrl: string | null;
    initialDeckSlideCount: number | null;
    externalDeckUrl: string | null;
    members: { fullName: string; college: string; isLead: boolean }[];
  };
  myScore: {
    scores: Record<string, number>;
    totalScore: number;
    notes: string | null;
    applicantFeedback: string | null;
    isDraft: boolean;
  } | null;
}

export function ScreenerWorkspaceClient({
  tenantSlug,
  rubric,
  assignments: initialAssignments,
}: {
  tenantSlug: string;
  rubric: RubricCriterion[];
  assignments: ScreeningItem[];
}) {
  const router = useRouter();
  const [items, setItems] = useState(initialAssignments);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialAssignments[0]?.assignmentId ?? null
  );
  const [scores, setScores] = useState<Record<string, number>>(
    initialAssignments[0]?.myScore?.scores ?? {}
  );
  const [notes, setNotes] = useState(initialAssignments[0]?.myScore?.notes ?? "");
  const [feedback, setFeedback] = useState(
    initialAssignments[0]?.myScore?.applicantFeedback ?? ""
  );
  const [recuseReason, setRecuseReason] = useState("");
  const [showRecuse, setShowRecuse] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const selected = items.find((i) => i.assignmentId === selectedId) ?? null;

  function selectItem(item: ScreeningItem) {
    setSelectedId(item.assignmentId);
    setScores(item.myScore?.scores ?? {});
    setNotes(item.myScore?.notes ?? "");
    setFeedback(item.myScore?.applicantFeedback ?? "");
    setMsg(null);
    setErr(null);
    setShowRecuse(false);
    setRecuseReason("");
  }

  const maxPts = rubric.reduce((s, r) => s + r.maxPoints, 0);
  const currentTotal = rubric.reduce((s, r) => s + (scores[r.key] ?? 0), 0);
  const completedCount = items.filter(
    (i) => i.status === "assigned" && i.myScore && !i.myScore.isDraft
  ).length;
  const activeCount = items.filter((i) => i.status === "assigned").length;

  async function save(submit: boolean) {
    if (!selected) return;
    setSaving(true);
    setMsg(null);
    setErr(null);
    const res = await fetch(
      `/api/tenants/${tenantSlug}/screening/${selected.assignmentId}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scores,
          notes,
          applicantFeedback: feedback,
          submit,
        }),
      }
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setErr(data.error || "Could not save score.");
      return;
    }
    setItems((prev) =>
      prev.map((it) =>
        it.assignmentId === selected.assignmentId
          ? { ...it, myScore: data.score }
          : it
      )
    );
    setMsg(submit ? "Final screening score submitted!" : "Draft saved.");
    router.refresh();
  }

  async function submitRecusal() {
    if (!selected || recuseReason.trim().length < 3) return;
    setSaving(true);
    setErr(null);
    const res = await fetch(
      `/api/tenants/${tenantSlug}/screening/${selected.assignmentId}/recuse`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: recuseReason }),
      }
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setErr(data.error || "Could not recuse.");
      return;
    }
    setItems((prev) =>
      prev.map((it) =>
        it.assignmentId === selected.assignmentId
          ? {
              ...it,
              status: "recused",
              recusalReason: recuseReason,
              myScore: null,
              application: { ...it.application, initialDeckUrl: null, externalDeckUrl: null },
            }
          : it
      )
    );
    setShowRecuse(false);
    setMsg("Recusal recorded. Organizer will reassign this entry.");
  }

  if (items.length === 0) {
    return (
      <main style={{ maxWidth: 720, margin: "60px auto", padding: "0 24px" }}>
        <div className="portal-card-bone" style={{ textAlign: "center", padding: 48 }}>
          <h1 className="font-display" style={{ fontSize: 36, color: "var(--navy)", margin: "0 0 8px" }}>
            No applications assigned yet
          </h1>
          <p style={{ color: "var(--ink-2)" }}>
            Once the organizer runs screening assignments, your blind review queue will appear here.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 1400, margin: "24px auto 60px", padding: "0 20px", display: "grid", gap: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div>
          <div className="mono-tag">Round 1 · Blind Screening</div>
          <h1 className="font-display" style={{ fontSize: 40, lineHeight: 0.95, color: "var(--navy)", margin: "4px 0" }}>
            Screener Queue
          </h1>
        </div>
        <div className="portal-badge green" style={{ fontSize: 13, padding: "6px 12px" }}>
          {completedCount} / {activeCount} Submitted
        </div>
      </div>

      {/* Queue Selector */}
      <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 6 }}>
        {items.map((item) => {
          const isSelected = item.assignmentId === selectedId;
          const badge =
            item.status === "recused"
              ? "Recused"
              : item.myScore && !item.myScore.isDraft
              ? `${item.myScore.totalScore}/${maxPts} ✓`
              : item.myScore
              ? "Draft"
              : "Pending";
          return (
            <button
              key={item.assignmentId}
              type="button"
              onClick={() => selectItem(item)}
              style={{
                border: isSelected ? "2px solid var(--green)" : "2px solid var(--rule)",
                background: isSelected ? "var(--sage-soft)" : "#fff",
                padding: "10px 14px",
                textAlign: "left",
                cursor: "pointer",
                minWidth: 190,
              }}
            >
              <div style={{ fontWeight: 800, color: "var(--navy)", fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {item.application.businessName}
              </div>
              <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 2 }}>
                {badge}
              </div>
            </button>
          );
        })}
      </div>

      {selected && (
        <div style={{ display: "grid", gridTemplateColumns: "1.15fr 0.85fr", gap: 20, alignItems: "start" }}>
          {/* LEFT: Application & Inline PDF Viewer */}
          <div className="portal-card" style={{ display: "grid", gap: 16 }}>
            <div>
              <div className="portal-badge">{selected.application.college}</div>
              <h2 className="font-display" style={{ fontSize: 34, color: "var(--navy)", margin: "8px 0 6px" }}>
                {selected.application.businessName}
              </h2>
              <p style={{ fontSize: 16, fontWeight: 600, color: "var(--ink)", margin: 0 }}>
                {selected.application.summary}
              </p>
              <div style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 6 }}>
                Team:{" "}
                {selected.application.members.map((m) => m.fullName).join(", ")}
              </div>
            </div>

            <div style={{ borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
              <div className="portal-label">Business Idea Description</div>
              <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 15, color: "var(--ink-2)" }}>
                {selected.application.ideaDescription}
              </p>
            </div>

            {selected.application.rationale && (
              <div style={{ borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
                <div className="portal-label">Rationale &amp; Supporting Info</div>
                <p style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 15, color: "var(--ink-2)" }}>
                  {selected.application.rationale}
                </p>
              </div>
            )}

            <div style={{ borderTop: "1px solid var(--rule)", paddingTop: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <span className="portal-label" style={{ margin: 0 }}>
                  Pitch Deck{" "}
                  {selected.application.initialDeckSlideCount
                    ? `(${selected.application.initialDeckSlideCount} slides)`
                    : ""}
                </span>
                <div style={{ display: "flex", gap: 10 }}>
                  {selected.application.initialDeckUrl && (
                    <a
                      href={selected.application.initialDeckUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: 13, fontWeight: 700, color: "var(--green)", display: "inline-flex", alignItems: "center", gap: 4 }}
                    >
                      Open PDF <ExternalLink size={13} />
                    </a>
                  )}
                  {selected.application.externalDeckUrl && (
                    <a
                      href={selected.application.externalDeckUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: 13, fontWeight: 700, color: "var(--navy)", display: "inline-flex", alignItems: "center", gap: 4 }}
                    >
                      External Deck <ExternalLink size={13} />
                    </a>
                  )}
                </div>
              </div>
              {selected.application.initialDeckUrl ? (
                <iframe
                  src={selected.application.initialDeckUrl}
                  title={`Pitch deck for ${selected.application.businessName}`}
                  style={{
                    width: "100%",
                    height: 480,
                    border: "2px solid var(--navy)",
                    background: "var(--bone)",
                  }}
                />
              ) : (
                <div style={{ padding: 20, background: "var(--bone)", border: "1px solid var(--rule)", fontSize: 14 }}>
                  {selected.status === "recused"
                    ? "You recused yourself from this entry, so its deck is not shown."
                    : "No PDF is available. If there is an external link, it is above."}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: 50-pt Round 1 Rubric */}
          <div className="portal-card-bone" style={{ display: "grid", gap: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div className="mono-tag">Elevator Pitch Rubric</div>
                <div style={{ fontSize: 13, color: "var(--ink-3)" }}>Blind — other screeners&apos; scores are hidden</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div className="font-display" style={{ fontSize: 42, lineHeight: 0.9, color: "var(--navy)" }}>
                  {currentTotal}
                </div>
                <div style={{ fontSize: 11, fontWeight: 700, color: "var(--ink-3)", textTransform: "uppercase" }}>
                  / {maxPts} PTS
                </div>
              </div>
            </div>

            {err && (
              <div style={{ background: "#fee2e2", border: "1px solid #dc2626", color: "#991b1b", padding: 10, fontSize: 14 }}>
                {err}
              </div>
            )}
            {msg && (
              <div style={{ background: "var(--sage-soft)", border: "1px solid var(--green)", color: "var(--green-deep)", padding: 10, fontSize: 14, fontWeight: 600 }}>
                {msg}
              </div>
            )}

            {selected.status === "recused" ? (
              <div style={{ padding: 16, background: "#fef3c7", border: "2px solid #d97706", color: "#92400e" }}>
                <strong>Recused:</strong> {selected.recusalReason}
              </div>
            ) : (
              <>
                {rubric.map((c) => (
                  <div key={c.key} style={{ borderTop: "1px solid var(--rule)", paddingTop: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                      <strong className="font-narrow" style={{ textTransform: "uppercase", color: "var(--navy)", fontSize: 16 }}>
                        {c.label}
                      </strong>
                      <span style={{ fontWeight: 800, color: "var(--green-deep)" }}>
                        {scores[c.key] ?? "—"}/{c.maxPoints}
                      </span>
                    </div>
                    <p style={{ fontSize: 13, color: "var(--ink-3)", margin: "4px 0 8px" }}>
                      {c.description}
                    </p>
                    <div style={{ display: "grid", gridTemplateColumns: `repeat(${c.maxPoints + 1}, 1fr)`, gap: 4 }}>
                      {Array.from({ length: c.maxPoints + 1 }, (_, n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setScores((prev) => ({ ...prev, [c.key]: n }))}
                          style={{
                            padding: "7px 0",
                            fontWeight: 700,
                            fontSize: 13,
                            border: scores[c.key] === n ? "2px solid var(--green)" : "1px solid var(--rule)",
                            background: scores[c.key] === n ? "var(--green)" : "#fff",
                            color: scores[c.key] === n ? "#fff" : "var(--navy)",
                            cursor: "pointer",
                          }}
                        >
                          {n}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}

                <div>
                  <label className="portal-label">Private Organizer Notes</label>
                  <textarea
                    className="portal-textarea"
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Internal rationale (not shown to applicant)"
                  />
                </div>

                <div>
                  <label className="portal-label">Optional Applicant Feedback</label>
                  <textarea
                    className="portal-textarea"
                    rows={2}
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                    placeholder="Constructive coaching feedback"
                  />
                </div>

                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <button type="button" disabled={saving} onClick={() => save(false)} className="cta-btn ghost" style={{ flex: 1 }}>
                    Save Draft
                  </button>
                  <button type="button" disabled={saving} onClick={() => save(true)} className="cta-btn" style={{ flex: 1 }}>
                    {selected.myScore && !selected.myScore.isDraft ? "Update Final Score" : "Submit Score →"}
                  </button>
                </div>

                {!showRecuse ? (
                  <button
                    type="button"
                    onClick={() => setShowRecuse(true)}
                    style={{
                      background: "none",
                      border: "none",
                      color: "#991b1b",
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      justifySelf: "start",
                    }}
                  >
                    <ShieldAlert size={14} /> Conflict of Interest? Recuse myself
                  </button>
                ) : (
                  <div style={{ border: "1px solid #dc2626", background: "#fff", padding: 12, display: "grid", gap: 8 }}>
                    <RecusalWarning asScreener hasScore={selected.myScore !== null} />
                    <label className="portal-label" htmlFor="recuse-reason" style={{ color: "#991b1b" }}>
                      Reason for recusal
                    </label>
                    <input
                      id="recuse-reason"
                      className="portal-input"
                      value={recuseReason}
                      maxLength={500}
                      onChange={(e) => setRecuseReason(e.target.value)}
                      placeholder="e.g., Family member / current student in my section"
                    />
                    <div style={{ display: "flex", gap: 8 }}>
                      <button type="button" className="cta-btn danger sm" onClick={submitRecusal} disabled={saving || recuseReason.trim().length < 3}>
                        Confirm Recusal
                      </button>
                      <button type="button" className="cta-btn ghost sm" onClick={() => setShowRecuse(false)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
