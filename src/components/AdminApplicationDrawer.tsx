"use client";

import { useEffect, useState } from "react";
import { CalendarClock, ExternalLink, X } from "lucide-react";
import { formatPhoneDisplay } from "@/lib/domain/phone";
import { isoToDatetimeLocalValue } from "@/lib/domain/admin";

interface DetailedApplication {
  id: string;
  businessName: string;
  summary: string;
  ideaDescription: string;
  rationale: string;
  college: string;
  enrollmentType: string;
  courseEnrolledConfirmed: boolean;
  isExistingBusiness: boolean;
  underRevenueCapConfirmed: boolean;
  isRepeatEntrant: boolean;
  newConceptConfirmed: boolean;
  ipAgreementConfirmed: boolean;
  initialDeckUrl: string | null;
  initialDeckFilename: string | null;
  initialDeckSlideCount: number | null;
  externalDeckUrl: string | null;
  finalDeckUrl: string | null;
  finalDeckFilename: string | null;
  finalDeckSlideCount: number | null;
  youtubeVideoUrl: string | null;
  status: string;
  submittedAt: string | null;
  deadlineOverrideUntil: string | null;
  alternateOrder: number | null;
  finalistConfirmed: boolean | null;
  finalistConfirmedAt: string | null;
  pitchOrder: number | null;
  leadName: string;
  leadEmail: string;
  leadPhone: string | null;
  leadPhoneVerified: boolean;
  members: {
    id: string;
    fullName: string;
    email: string;
    college: string;
    isLead: boolean;
  }[];
  screeningReviews: {
    assignmentId: string;
    screenerName: string;
    screenerEmail: string;
    assignmentStatus: string;
    recusalReason: string | null;
    totalScore: number | null;
    notes: string | null;
    applicantFeedback: string | null;
    isDraft: boolean | null;
    submittedAt: string | null;
  }[];
}

interface AdminApplicationDrawerProps {
  tenantSlug: string;
  applicationId: string;
  onClose: () => void;
  onOverrideUpdated: (appId: string, deadlineOverrideUntil: string | null) => void;
}

export function AdminApplicationDrawer({
  tenantSlug,
  applicationId,
  onClose,
  onOverrideUpdated,
}: AdminApplicationDrawerProps) {
  const [app, setApp] = useState<DetailedApplication | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overrideInput, setOverrideInput] = useState("");
  const [savingOverride, setSavingOverride] = useState(false);
  const [overrideMsg, setOverrideMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/tenants/${tenantSlug}/admin/applications/${applicationId}`
        );
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data.error || "Could not load application details.");
          return;
        }
        setApp(data.application);
        setOverrideInput(
          isoToDatetimeLocalValue(data.application.deadlineOverrideUntil)
        );
      } catch {
        if (!cancelled) setError("Network error loading application.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [tenantSlug, applicationId]);

  async function saveDeadlineOverride(clear: boolean) {
    setSavingOverride(true);
    setOverrideMsg(null);
    setError(null);
    try {
      let nextIso: string | null = null;
      if (!clear) {
        if (!overrideInput.trim()) {
          setError("Choose a date and time for the extension, or click Clear.");
          setSavingOverride(false);
          return;
        }
        const parsed = new Date(overrideInput);
        if (Number.isNaN(parsed.getTime())) {
          setError("Invalid extension date/time.");
          setSavingOverride(false);
          return;
        }
        nextIso = parsed.toISOString();
      }

      const res = await fetch(
        `/api/tenants/${tenantSlug}/admin/applications/${applicationId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deadlineOverrideUntil: nextIso }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not update deadline override.");
        return;
      }

      const savedIso = data.application.deadlineOverrideUntil ?? null;
      setApp((prev) =>
        prev ? { ...prev, deadlineOverrideUntil: savedIso } : prev
      );
      setOverrideInput(isoToDatetimeLocalValue(savedIso));
      setOverrideMsg(
        savedIso
          ? `Extension saved until ${new Date(savedIso).toLocaleString()}.`
          : "Deadline override cleared."
      );
      onOverrideUpdated(applicationId, savedIso);
    } catch {
      setError("Network error saving deadline override.");
    } finally {
      setSavingOverride(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Application details"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 110,
        background: "rgba(14, 29, 44, 0.65)",
        display: "flex",
        justifyContent: "flex-end",
      }}
    >
      <div
        style={{
          width: "min(720px, 100vw)",
          height: "100vh",
          background: "var(--paper)",
          borderLeft: "4px solid var(--navy)",
          overflowY: "auto",
          padding: 24,
          display: "grid",
          gap: 18,
          alignContent: "start",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 12,
            borderBottom: "2px solid var(--navy)",
            paddingBottom: 14,
          }}
        >
          <div>
            <div className="mono-tag">Application Inspector</div>
            <h2
              className="font-display"
              style={{ fontSize: 34, color: "var(--navy)", margin: "4px 0 0" }}
            >
              {app?.businessName || "Loading..."}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close detail drawer"
            className="cta-btn ghost sm"
          >
            <X size={16} /> Close
          </button>
        </div>

        {error && (
          <div
            style={{
              background: "#fee2e2",
              border: "2px solid #dc2626",
              color: "#991b1b",
              padding: 12,
              fontSize: 14,
            }}
          >
            {error}
          </div>
        )}

        {loading ? (
          <div style={{ padding: 24, color: "var(--ink-3)" }}>
            Loading application details...
          </div>
        ) : app ? (
          <>
            {/* Status badges */}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <span
                className={
                  app.status === "finalist"
                    ? "portal-badge green"
                    : app.status === "withdrawn"
                    ? "portal-badge red"
                    : "portal-badge navy"
                }
              >
                Status: {app.status.replace("_", " ")}
              </span>
              {app.pitchOrder && (
                <span className="portal-badge green">
                  Pitch Order #{app.pitchOrder}
                </span>
              )}
              {app.alternateOrder && (
                <span className="portal-badge amber">
                  Alternate #{app.alternateOrder}
                </span>
              )}
              {app.status === "finalist" && (
                <span
                  className={
                    app.finalistConfirmed
                      ? "portal-badge green"
                      : "portal-badge amber"
                  }
                >
                  {app.finalistConfirmed
                    ? "Attendance Confirmed"
                    : "Attendance Pending"}
                </span>
              )}
              {app.deadlineOverrideUntil && (
                <span className="portal-badge amber">
                  Override until{" "}
                  {new Date(app.deadlineOverrideUntil).toLocaleString()}
                </span>
              )}
            </div>

            {/* Lead & College */}
            <div className="portal-card" style={{ display: "grid", gap: 8, fontSize: 14 }}>
              <div>
                <strong>Lead Applicant:</strong> {app.leadName} ({app.leadEmail})
              </div>
              <div>
                <strong>Phone:</strong> {formatPhoneDisplay(app.leadPhone) || "—"}{" "}
                <span
                  className={
                    app.leadPhoneVerified ? "portal-badge green" : "portal-badge amber"
                  }
                >
                  {app.leadPhoneVerified ? "OTP Verified" : "Unverified"}
                </span>
              </div>
              <div>
                <strong>College &amp; Enrollment:</strong> {app.college} ·{" "}
                {app.enrollmentType}
              </div>
              <div>
                <strong>Submitted:</strong>{" "}
                {app.submittedAt
                  ? new Date(app.submittedAt).toLocaleString()
                  : "Not submitted (draft)"}
              </div>
              <div style={{ fontSize: 13, color: "var(--ink-3)" }}>
                Attestations: Enrolled{" "}
                {app.courseEnrolledConfirmed ? "✓" : "✗"} · Existing Biz{" "}
                {app.isExistingBusiness
                  ? app.underRevenueCapConfirmed
                    ? "Yes (under cap ✓)"
                    : "Yes (cap unconfirmed ✗)"
                  : "No"}{" "}
                · Repeat{" "}
                {app.isRepeatEntrant
                  ? app.newConceptConfirmed
                    ? "Yes (new concept ✓)"
                    : "Yes (unconfirmed ✗)"
                  : "No"}{" "}
                · IP Terms {app.ipAgreementConfirmed ? "✓" : "✗"}
              </div>
            </div>

            {/* Deadline Override Control */}
            <div
              className="portal-card-bone"
              style={{ display: "grid", gap: 10 }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  color: "var(--navy)",
                  fontFamily: "var(--narrow)",
                  fontWeight: 700,
                  textTransform: "uppercase",
                  letterSpacing: "0.08em",
                  fontSize: 13,
                }}
              >
                <CalendarClock size={16} color="var(--green)" />
                Per-Applicant Deadline Override
              </div>
              <div style={{ fontSize: 13, color: "var(--ink-2)" }}>
                Grant a personal extension allowing this applicant to edit or
                submit past the cycle deadline (or clear an existing override).
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  type="datetime-local"
                  className="portal-input"
                  style={{ maxWidth: 260 }}
                  value={overrideInput}
                  onChange={(e) => setOverrideInput(e.target.value)}
                />
                <button
                  type="button"
                  disabled={savingOverride}
                  onClick={() => saveDeadlineOverride(false)}
                  className="cta-btn sm"
                >
                  Save Extension
                </button>
                {app.deadlineOverrideUntil && (
                  <button
                    type="button"
                    disabled={savingOverride}
                    onClick={() => saveDeadlineOverride(true)}
                    className="cta-btn ghost sm"
                  >
                    Clear Override
                  </button>
                )}
              </div>
              {overrideMsg && (
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--green-deep)" }}>
                  {overrideMsg}
                </div>
              )}
            </div>

            {/* Decks & Links */}
            <div className="portal-card" style={{ display: "grid", gap: 10, fontSize: 14 }}>
              <div className="portal-label" style={{ margin: 0 }}>
                Pitch Decks &amp; Media
              </div>
              <div>
                <strong>Initial PDF Deck:</strong>{" "}
                {app.initialDeckUrl ? (
                  <a
                    href={app.initialDeckUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--green)", fontWeight: 700 }}
                  >
                    {app.initialDeckFilename || "Open initial deck"} (
                    {app.initialDeckSlideCount ?? "?"} slides){" "}
                    <ExternalLink size={12} style={{ display: "inline" }} />
                  </a>
                ) : (
                  "None uploaded"
                )}
              </div>
              <div>
                <strong>Final-Draft PDF Deck:</strong>{" "}
                {app.finalDeckUrl ? (
                  <a
                    href={app.finalDeckUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--green)", fontWeight: 700 }}
                  >
                    {app.finalDeckFilename || "Open final deck"} (
                    {app.finalDeckSlideCount ?? "?"} slides){" "}
                    <ExternalLink size={12} style={{ display: "inline" }} />
                  </a>
                ) : (
                  "None uploaded"
                )}
              </div>
              {app.externalDeckUrl && (
                <div>
                  <strong>External Link:</strong>{" "}
                  <a
                    href={app.externalDeckUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--navy)", wordBreak: "break-all" }}
                  >
                    {app.externalDeckUrl}
                  </a>
                </div>
              )}
              <div>
                <strong>1-Min YouTube URL:</strong>{" "}
                {app.youtubeVideoUrl ? (
                  <a
                    href={app.youtubeVideoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--green)", wordBreak: "break-all" }}
                  >
                    {app.youtubeVideoUrl}
                  </a>
                ) : (
                  "None"
                )}
              </div>
            </div>

            {/* Written Responses */}
            <div className="portal-card" style={{ display: "grid", gap: 12, fontSize: 14 }}>
              <div>
                <div className="portal-label">Summary</div>
                <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                  {app.summary || "—"}
                </p>
              </div>
              <div>
                <div className="portal-label">Full Idea Description</div>
                <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                  {app.ideaDescription || "—"}
                </p>
              </div>
              {app.rationale && (
                <div>
                  <div className="portal-label">Rationale &amp; Supporting Info</div>
                  <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                    {app.rationale}
                  </p>
                </div>
              )}
            </div>

            {/* Team Members */}
            <div className="portal-card" style={{ display: "grid", gap: 8, fontSize: 14 }}>
              <div className="portal-label" style={{ margin: 0 }}>
                Team Members ({app.members.length})
              </div>
              {app.members.map((m) => (
                <div
                  key={m.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "6px 0",
                    borderTop: "1px solid var(--rule)",
                  }}
                >
                  <div>
                    <strong>{m.fullName}</strong>
                    {m.isLead && (
                      <span className="portal-badge green" style={{ marginLeft: 6 }}>
                        Lead
                      </span>
                    )}
                    <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
                      {m.email}
                    </div>
                  </div>
                  <div style={{ fontSize: 13, color: "var(--ink-2)" }}>
                    {m.college}
                  </div>
                </div>
              ))}
            </div>

            {/* Screener Scores & Coaching Feedback */}
            <div className="portal-card" style={{ display: "grid", gap: 10, fontSize: 14 }}>
              <div className="portal-label" style={{ margin: 0 }}>
                Round 1 Screener Scores &amp; Coaching Feedback (
                {app.screeningReviews.length})
              </div>
              {app.screeningReviews.length === 0 ? (
                <div style={{ color: "var(--ink-3)" }}>
                  No screeners assigned yet.
                </div>
              ) : (
                app.screeningReviews.map((rev) => (
                  <div
                    key={rev.assignmentId}
                    style={{
                      border: "1px solid var(--rule)",
                      background: "var(--bone)",
                      padding: 12,
                      display: "grid",
                      gap: 6,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <strong>{rev.screenerName}</strong>
                      {rev.assignmentStatus === "recused" ? (
                        <span className="portal-badge red">Recused</span>
                      ) : rev.totalScore !== null ? (
                        <span
                          className={
                            rev.isDraft ? "portal-badge amber" : "portal-badge green"
                          }
                        >
                          {rev.totalScore} / 50 {rev.isDraft ? "(draft)" : ""}
                        </span>
                      ) : (
                        <span className="portal-badge">Pending</span>
                      )}
                    </div>
                    {rev.recusalReason && (
                      <div style={{ fontSize: 13, color: "#991b1b" }}>
                        Recusal reason: {rev.recusalReason}
                      </div>
                    )}
                    {rev.notes && (
                      <div style={{ fontSize: 13, color: "var(--ink-2)" }}>
                        <strong>Internal notes:</strong> {rev.notes}
                      </div>
                    )}
                    {rev.applicantFeedback && (
                      <div
                        style={{
                          fontSize: 13,
                          color: "var(--navy)",
                          background: "#fff",
                          padding: 8,
                          borderLeft: "3px solid var(--green)",
                        }}
                      >
                        <strong>Applicant coaching feedback:</strong>{" "}
                        {rev.applicantFeedback}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
