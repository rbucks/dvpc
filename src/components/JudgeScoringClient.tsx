"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, ListOrdered } from "lucide-react";
import { RecusalWarning } from "@/components/RecusalWarning";
import { JUDGING_CLOSED } from "@/lib/domain/judging";
import type { RubricCriterion } from "@/lib/domain/rubric";

interface FinalistItem {
  id: string;
  businessName: string;
  summary: string;
  college: string;
  pitchOrder: number;
  deckUrl: string | null;
  externalDeckUrl: string | null;
  /** They recused themselves from this team, as a screener or as a judge. */
  deckHidden: boolean;
  youtubeVideoUrl: string | null;
  members: { fullName: string; college: string; isLead: boolean }[];
  /** Set if this judge recused themselves from the team, in either role. */
  recusalReason: string | null;
  /** They did so as a screener, and it carries over to the final. */
  recusedAsScreener: boolean;
  myScore: {
    scores: Record<string, number>;
    totalScore: number;
    notes: string | null;
    isDraft: boolean;
    /** Changes saved after submitting. The score above still counts. */
    draft: { scores: Record<string, number>; totalScore: number; notes: string | null } | null;
  } | null;
}

/** What to put in the form: the newest numbers the judge wrote. */
const latest = (f: FinalistItem | undefined) => f?.myScore?.draft ?? f?.myScore ?? null;

export function JudgeScoringClient({
  tenantSlug,
  pitchFormatLabel,
  rubric,
  finalists: initialFinalists,
  canScore: isJudge,
  resultsPublished,
}: {
  tenantSlug: string;
  pitchFormatLabel: string;
  rubric: RubricCriterion[];
  finalists: FinalistItem[];
  /** False for an organizer who is not a judge: they can look but not score. */
  canScore: boolean;
  /** Judging is closed while results are published. */
  resultsPublished: boolean;
}) {
  const canScore = isJudge && !resultsPublished;
  const router = useRouter();
  const [finalists, setFinalists] = useState(initialFinalists);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialFinalists[0]?.id ?? null
  );
  const [scores, setScores] = useState<Record<string, number>>(
    latest(initialFinalists[0])?.scores ?? {}
  );
  const [notes, setNotes] = useState(latest(initialFinalists[0])?.notes ?? "");
  const [showSummary, setShowSummary] = useState(false);
  const [saving, setSaving] = useState(false);
  const [recusing, setRecusing] = useState(false);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const maxPts = rubric.reduce((s, c) => s + c.maxPoints, 0);
  const currentTotal = rubric.reduce((s, c) => s + (scores[c.key] ?? 0), 0);
  const selected = finalists.find((f) => f.id === selectedId) ?? null;

  const toScore = finalists.filter((f) => !f.recusalReason).length;
  const submittedCount = finalists.filter(
    (f) => f.myScore && !f.myScore.isDraft
  ).length;

  function selectFinalist(f: FinalistItem) {
    setSelectedId(f.id);
    setScores(latest(f)?.scores ?? {});
    setNotes(latest(f)?.notes ?? "");
    setShowSummary(false);
    setRecusing(false);
    setReason("");
    setMsg(null);
    setErr(null);
  }

  async function save(submit: boolean) {
    if (!selected) return;
    setSaving(true);
    setMsg(null);
    setErr(null);
    const res = await fetch(
      `/api/tenants/${tenantSlug}/judging/${selected.id}`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scores, notes, submit }),
      }
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setErr(data.error || "Could not save score.");
      // Shows that judging is closed.
      if (data.code === JUDGING_CLOSED.code) router.refresh();
      return;
    }
    setFinalists((prev) =>
      prev.map((f) => (f.id === selected.id ? { ...f, myScore: data.score } : f))
    );
    setMsg(
      submit
        ? "Live score submitted!"
        : data.score.draft
          ? `Draft saved. Your submitted score of ${data.score.totalScore}/${maxPts} still counts until you submit again.`
          : "Draft saved. It does not count until you submit it."
    );
    router.refresh();
  }

  async function recuse() {
    if (!selected || reason.trim().length < 3) return;
    setSaving(true);
    setMsg(null);
    setErr(null);
    const res = await fetch(`/api/tenants/${tenantSlug}/judging/${selected.id}/recuse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setErr(data.error || "Could not recuse.");
      if (data.code === JUDGING_CLOSED.code) router.refresh();
      return;
    }
    setFinalists((prev) =>
      prev.map((f) =>
        f.id === selected.id
          ? {
              ...f,
              recusalReason: reason.trim(),
              myScore: null,
              deckUrl: null,
              externalDeckUrl: null,
              deckHidden: true,
            }
          : f
      )
    );
    setScores({});
    setNotes("");
    setRecusing(false);
    router.refresh();
  }

  if (finalists.length === 0) {
    return (
      <main style={{ maxWidth: 680, margin: "60px auto", padding: "0 24px" }}>
        <div className="portal-card-bone" style={{ textAlign: "center", padding: 48 }}>
          <h1 className="font-display" style={{ fontSize: 36, color: "var(--navy)", margin: "0 0 8px" }}>
            No confirmed finalists yet
          </h1>
          <p style={{ color: "var(--ink-2)" }}>
            Once the organizer promotes the finalist slate, teams will appear here in pitch order.
          </p>
        </div>
      </main>
    );
  }

  const rankedMine = [...finalists].sort((a, b) => {
    const as = a.myScore?.totalScore ?? -1;
    const bs = b.myScore?.totalScore ?? -1;
    return bs - as;
  });

  return (
    <main style={{ maxWidth: 960, margin: "24px auto 72px", padding: "0 16px", display: "grid", gap: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div className="mono-tag">Round 2 · Live Final · Fresh Zero Start</div>
          <h1 className="font-display" style={{ fontSize: 40, lineHeight: 0.95, color: "var(--navy)", margin: "4px 0" }}>
            Judge Scoring Card
          </h1>
          <div style={{ fontSize: 13, color: "var(--ink-3)" }}>
            {pitchFormatLabel}. Screening scores do not carry over.
          </div>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <span className="portal-badge green" style={{ fontSize: 13, padding: "6px 12px" }}>
            {submittedCount} / {toScore} Scored
          </span>
          <button
            type="button"
            className="cta-btn ghost sm"
            onClick={() => setShowSummary((v) => !v)}
          >
            <ListOrdered size={15} /> {showSummary ? "Back to Card" : "My Rankings"}
          </button>
        </div>
      </div>

      {resultsPublished && (
        <div role="status" style={{ background: "#fef3c7", border: "1px solid #d97706", color: "#92400e", padding: 12, fontSize: 14 }}>
          <strong>Results are published, so judging is closed.</strong> You can look at your
          scores, but not change them or recuse yourself. If the organizer takes the results
          back to draft, reload this page to go on.
        </div>
      )}

      {/* Pitch Order Selector Bar */}
      <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 6 }}>
        {finalists.map((f) => {
          const isActive = f.id === selectedId && !showSummary;
          const done = f.myScore && !f.myScore.isDraft;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => selectFinalist(f)}
              style={{
                minWidth: 140,
                padding: "10px 12px",
                border: isActive ? "2px solid var(--green)" : "2px solid var(--rule)",
                background: isActive ? "var(--sage-soft)" : done ? "#f0fdf4" : "#fff",
                textAlign: "left",
                cursor: "pointer",
              }}
            >
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--green)", fontFamily: "var(--narrow)", textTransform: "uppercase" }}>
                #{f.pitchOrder} {done ? `· ${f.myScore!.totalScore}/${maxPts} ✓` : ""}
                {f.myScore?.draft ? " · draft" : ""}
                {f.recusalReason ? " · recused" : ""}
              </div>
              <div style={{ fontWeight: 800, color: "var(--navy)", fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {f.businessName}
              </div>
            </button>
          );
        })}
      </div>

      {showSummary ? (
        <div className="portal-card">
          <h2 className="font-display" style={{ fontSize: 30, color: "var(--navy)", margin: "0 0 14px" }}>
            My Rankings Summary (Deliberation Reference)
          </h2>
          <div style={{ display: "grid", gap: 10 }}>
            {rankedMine.map((f, idx) => (
              <button
                key={f.id}
                type="button"
                onClick={() => selectFinalist(f)}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: 14,
                  border: "1px solid var(--rule)",
                  background: "var(--bone)",
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <div>
                  <strong>
                    {idx + 1}. {f.businessName}
                  </strong>
                  <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
                    Pitch #{f.pitchOrder} · {f.members.map((m) => m.fullName).join(", ")}
                  </div>
                </div>
                <div className="font-display" style={{ fontSize: 30, color: "var(--green-deep)" }}>
                  {f.myScore ? `${f.myScore.totalScore}/${maxPts}` : f.recusalReason ? "Recused" : "—"}
                  {f.myScore?.isDraft && <span style={{ fontSize: 14 }}> draft</span>}
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : (
        selected && (
          <div className="portal-card" style={{ display: "grid", gap: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, flexWrap: "wrap", borderBottom: "2px solid var(--navy)", paddingBottom: 16 }}>
              <div>
                <div className="mono-tag">Pitch #{selected.pitchOrder} · {selected.college}</div>
                <h2 className="font-display" style={{ fontSize: 36, lineHeight: 0.95, color: "var(--navy)", margin: "6px 0" }}>
                  {selected.businessName}
                </h2>
                <p style={{ margin: 0, color: "var(--ink-2)", fontSize: 15 }}>
                  {selected.summary}
                </p>
                <div style={{ marginTop: 8, fontSize: 13, color: "var(--ink-3)", display: "flex", gap: 14, flexWrap: "wrap" }}>
                  <span>{selected.members.map((m) => m.fullName).join(", ")}</span>
                  {selected.deckUrl && (
                    <a
                      href={selected.deckUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--green)", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 4 }}
                    >
                      Final Deck <ExternalLink size={13} />
                    </a>
                  )}
                  {selected.deckHidden && <span>You recused yourself, so the deck is not shown.</span>}
                  {selected.youtubeVideoUrl && (
                    <a
                      href={selected.youtubeVideoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--navy)", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 4 }}
                    >
                      1-Min Video <ExternalLink size={13} />
                    </a>
                  )}
                </div>
              </div>
              <div style={{ textAlign: "right", minWidth: 90 }}>
                <div className="font-display" style={{ fontSize: 52, lineHeight: 0.85, color: "var(--green)" }}>
                  {currentTotal}
                </div>
                <div style={{ fontSize: 11, fontWeight: 700, color: "var(--ink-3)", textTransform: "uppercase", marginTop: 4 }}>
                  / {maxPts} PTS
                </div>
              </div>
            </div>

            {selected.myScore && !selected.myScore.isDraft && !msg && (
              <div role="status" style={{ background: "var(--bone)", border: "1px solid var(--rule)", padding: 10, fontSize: 14 }}>
                You submitted <strong>{selected.myScore.totalScore}/{maxPts}</strong>, and that score counts.
                {selected.myScore.draft &&
                  ` Below is a later draft of ${selected.myScore.draft.totalScore}/${maxPts}. It is separate, and counts only if you submit it.`}
              </div>
            )}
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

            {selected.recusalReason ? (
              <div style={{ padding: 16, background: "#fef3c7", border: "2px solid #d97706", color: "#92400e" }}>
                <strong>
                  You recused yourself from this team{selected.recusedAsScreener && " as a screener"}:
                </strong>{" "}
                {selected.recusalReason}
                {selected.recusedAsScreener && (
                  <p style={{ margin: "8px 0 0" }}>
                    This carries over from screening, so you cannot score the team in the final
                    either. If it is a mistake, tell the organizer.
                  </p>
                )}
              </div>
            ) : (
              <>
                {rubric.map((c) => (
                  <div key={c.key} style={{ borderBottom: "1px solid var(--rule)", paddingBottom: 14 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                      <strong className="font-narrow" style={{ fontSize: 18, textTransform: "uppercase", color: "var(--navy)" }}>
                        {c.label}
                      </strong>
                      <span style={{ fontSize: 18, fontWeight: 800, color: "var(--green)" }}>
                        {scores[c.key] ?? "—"}/{c.maxPoints}
                      </span>
                    </div>
                    <p style={{ margin: "4px 0 10px", fontSize: 14, color: "var(--ink-3)" }}>
                      {c.description}
                    </p>
                    <div style={{ display: "grid", gridTemplateColumns: `repeat(${c.maxPoints + 1}, minmax(0, 1fr))`, gap: 5 }}>
                      {Array.from({ length: c.maxPoints + 1 }, (_, n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setScores((prev) => ({ ...prev, [c.key]: n }))}
                          style={{
                            padding: "12px 0",
                            fontWeight: 800,
                            fontSize: 15,
                            border: scores[c.key] === n ? "2px solid var(--green)" : "1px solid var(--rule)",
                            background: scores[c.key] === n ? "var(--green)" : "var(--bone)",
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
                  <label className="portal-label">Private Judge Notes</label>
                  <textarea
                    className="portal-textarea"
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Notes for 11:00am deliberation (only visible to you and organizers)"
                  />
                </div>

                {!isJudge && (
                  <p style={{ margin: 0, fontSize: 14, color: "var(--ink-3)" }}>
                    You are not a judge for this cycle, so you can look but not score. To
                    score, add yourself to the roster as a judge.
                  </p>
                )}
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                  <button type="button" disabled={saving || !canScore} onClick={() => save(false)} className="cta-btn ghost lg" style={{ flex: 1 }}>
                    Save Draft
                  </button>
                  <button type="button" disabled={saving || !canScore} onClick={() => save(true)} className="cta-btn lg" style={{ flex: 1 }}>
                    {selected.myScore && !selected.myScore.isDraft ? "Update Live Score" : "Submit Live Score →"}
                  </button>
                </div>
                {canScore &&
                  (recusing ? (
                    <div style={{ border: "1px solid #dc2626", background: "#fff", padding: 12, display: "grid", gap: 8 }}>
                      <RecusalWarning hasScore={selected.myScore !== null} />
                      <label className="portal-label" htmlFor="recuse-reason" style={{ color: "#991b1b" }}>
                        Reason for recusal
                      </label>
                      <input
                        id="recuse-reason"
                        className="portal-input"
                        value={reason}
                        maxLength={500}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="e.g., Family member / current student in my section"
                      />
                      <div style={{ display: "flex", gap: 8 }}>
                        <button type="button" className="cta-btn danger sm" onClick={recuse} disabled={saving || reason.trim().length < 3}>
                          Confirm Recusal
                        </button>
                        <button type="button" className="cta-btn ghost sm" onClick={() => setRecusing(false)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setRecusing(true)}
                      style={{ background: "none", border: "none", color: "#991b1b", fontSize: 13, fontWeight: 700, cursor: "pointer", justifySelf: "start" }}
                    >
                      Conflict of Interest? Recuse myself
                    </button>
                  ))}
              </>
            )}
          </div>
        )
      )}
    </main>
  );
}
