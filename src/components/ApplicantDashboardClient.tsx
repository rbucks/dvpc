"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  MessageSquareQuote,
  Trash2,
  Upload,
  Youtube,
} from "lucide-react";
import { PhoneVerificationGate } from "@/components/PhoneVerificationGate";
import { EmailVerificationBanner } from "@/components/EmailVerificationBanner";
import { isFinalistActionLocked } from "@/lib/domain/cycle";
import { canWithdrawApplication } from "@/lib/domain/application";
import { STILL_CHECKING, uploadDeck } from "@/lib/upload-deck";

interface AppSummary {
  id: string;
  businessName: string;
  summary: string;
  college: string;
  status: string;
  alternateOrder: number | null;
  cycleYear: number;
  cyclePhase: string;
  cycleMaxSlides: number;
  canEdit: boolean;
  initialDeckUrl: string | null;
  initialDeckSlideCount: number | null;
  finalDeckUrl: string | null;
  finalDeckSlideCount: number | null;
  youtubeVideoUrl: string | null;
  finalistConfirmed: boolean | null;
  pitchOrder: number | null;
  awardRank: string | null;
  isPeoplesChoiceWinner: boolean;
  screenerFeedback: string[];
}

interface Props {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  userEmail: string;
  emailVerified: boolean;
  emailJustVerified?: boolean;
  justSubmitted?: boolean;
  submittedAppId?: string | null;
  /** Set when the receipt for that submission did not certainly go out. */
  receiptProblem?: "failed" | "unknown" | null;
  requirePhoneVerification: boolean;
  initialPhoneVerified: boolean;
  initialPhoneNumber: string | null;
  activeCycle: {
    id: string;
    year: number;
    phase: string;
    maxSlides: number;
    isOpen: boolean;
  } | null;
  applications: AppSummary[];
}

const STATUS_BADGE: Record<string, string> = {
  draft: "portal-badge",
  submitted: "portal-badge navy",
  under_review: "portal-badge amber",
  finalist: "portal-badge green",
  alternate: "portal-badge amber",
  not_selected: "portal-badge",
  withdrawn: "portal-badge red",
};

export function ApplicantDashboardClient({
  tenantId,
  tenantSlug,
  tenantName,
  userEmail,
  emailVerified,
  emailJustVerified = false,
  justSubmitted = false,
  submittedAppId = null,
  receiptProblem = null,
  requirePhoneVerification,
  initialPhoneVerified,
  initialPhoneNumber,
  activeCycle,
  applications: initialApps,
}: Props) {
  const router = useRouter();
  const [phoneVerified, setPhoneVerified] = useState(
    !requirePhoneVerification || initialPhoneVerified
  );
  const [apps, setApps] = useState(initialApps);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [ytDrafts, setYtDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialApps.map((a) => [a.id, a.youtubeVideoUrl || ""]))
  );
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [failedDeck, setFailedDeck] = useState<{
    appId: string;
    error: string;
    retry: File | null;
  } | null>(null);
  const [showSubmittedBanner, setShowSubmittedBanner] = useState(justSubmitted);

  // Confirmation modal state for withdrawals and draft deletions
  const [confirmModal, setConfirmModal] = useState<{
    kind: "delete" | "withdraw";
    appId: string;
    businessName: string;
    status: string;
  } | null>(null);

  const finalistsCount = apps.filter(
    (a) =>
      a.status === "finalist" &&
      activeCycle &&
      a.cycleYear === activeCycle.year
  ).length;

  const submittedApp = submittedAppId
    ? apps.find((a) => a.id === submittedAppId)
    : null;

  async function confirmFinalistSpot(appId: string) {
    setBusyId(appId);
    setFeedback(null);
    setErrorMsg(null);
    const r = await fetch(`/api/tenants/${tenantSlug}/applications/${appId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ finalistAction: "confirm" }),
    });
    const data = await r.json();
    setBusyId(null);
    if (!r.ok) {
      setErrorMsg(data.error || "Could not confirm finalist spot.");
      return;
    }
    setApps((prev) =>
      prev.map((a) =>
        a.id === appId
          ? {
              ...a,
              finalistConfirmed: data.application.finalistConfirmed,
              status: data.application.status,
            }
          : a
      )
    );
    setFeedback("Your finalist spot is confirmed!");
  }

  async function executeWithdraw(appId: string) {
    setBusyId(appId);
    setFeedback(null);
    setErrorMsg(null);
    const r = await fetch(`/api/tenants/${tenantSlug}/applications/${appId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "withdraw" }),
    });
    const data = await r.json();
    setBusyId(null);
    setConfirmModal(null);
    if (!r.ok) {
      setErrorMsg(data.error || "Could not withdraw application.");
      return;
    }
    setApps((prev) =>
      prev.map((a) =>
        a.id === appId
          ? {
              ...a,
              finalistConfirmed: data.application.finalistConfirmed,
              status: data.application.status,
              canEdit: false,
            }
          : a
      )
    );
    setFeedback("Application withdrawn.");
  }

  async function executeDeleteDraft(appId: string) {
    setBusyId(appId);
    setFeedback(null);
    setErrorMsg(null);
    const r = await fetch(`/api/tenants/${tenantSlug}/applications/${appId}`, {
      method: "DELETE",
    });
    const data = await r.json();
    setBusyId(null);
    setConfirmModal(null);
    if (!r.ok) {
      setErrorMsg(data.error || "Could not delete draft.");
      return;
    }
    setApps((prev) => prev.filter((a) => a.id !== appId));
    setFeedback("Draft deleted.");
  }

  async function uploadFinalDeck(appId: string, file: File) {
    setBusyId(appId);
    setFeedback(null);
    setErrorMsg(null);
    setFailedDeck(null);
    setFeedback("Uploading your final deck. Please keep this page open.");
    const result = await uploadDeck(tenantSlug, appId, "final", file, () =>
      setFeedback(STILL_CHECKING)
    );
    setBusyId(null);
    if (!result.ok) {
      setFeedback(null);
      setFailedDeck({ appId, error: result.error, retry: result.canRetry ? file : null });
      return;
    }
    setApps((prev) =>
      prev.map((a) =>
        a.id === appId
          ? {
              ...a,
              finalDeckUrl: result.url,
              finalDeckSlideCount: result.slideCount,
            }
          : a
      )
    );
    setFeedback(`Final deck uploaded (${result.slideCount} slides).`);
  }

  async function saveYoutube(appId: string) {
    setBusyId(appId);
    setFeedback(null);
    setErrorMsg(null);
    const r = await fetch(`/api/tenants/${tenantSlug}/applications/${appId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ youtubeVideoUrl: ytDrafts[appId] || null }),
    });
    const data = await r.json();
    setBusyId(null);
    if (!r.ok) {
      setErrorMsg(data.error || "Could not save video link.");
      return;
    }
    setApps((prev) =>
      prev.map((a) =>
        a.id === appId
          ? { ...a, youtubeVideoUrl: data.application.youtubeVideoUrl }
          : a
      )
    );
    setFeedback("Saved optional 1-minute YouTube video link.");
  }

  return (
    <main
      className="one-column"
      style={{
        maxWidth: 1080,
        margin: "36px auto",
        padding: "0 24px",
        gap: 24,
        overflowWrap: "break-word",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-end",
          gap: 16,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div className="mono-tag">{tenantName}</div>
          <h1
            className="font-display"
            style={{
              fontSize: 48,
              lineHeight: 0.95,
              color: "var(--navy)",
              margin: "6px 0",
            }}
          >
            Applicant Dashboard
          </h1>
          <p style={{ margin: 0, color: "var(--ink-2)" }}>
            Track your entries across competition cycles, upload decks, and
            confirm finalist participation.
          </p>
        </div>
        {phoneVerified && activeCycle?.isOpen && (
          <Link href={`/${tenantSlug}/apply`} className="cta-btn lg">
            + New Application
          </Link>
        )}
      </div>

      <EmailVerificationBanner
        email={userEmail}
        emailVerified={emailVerified}
        callbackURL={`/${tenantSlug}/dashboard?emailVerified=1`}
        justVerified={emailJustVerified}
      />

      {showSubmittedBanner && (
        <div
          role="status"
          style={{
            background: "var(--sage-soft)",
            border: "2px solid var(--green)",
            padding: "16px 18px",
            color: "var(--green-deep)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 14,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12, minWidth: 0 }}>
            <CheckCircle2 size={22} style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ minWidth: 0 }}>
              <strong style={{ fontSize: 16 }}>
                Application submitted
                {submittedApp ? `: ${submittedApp.businessName}` : ""}!
              </strong>
              <div style={{ fontSize: 14, marginTop: 3 }}>
                {receiptProblem ? (
                  <>
                    Your entry is in, so don&apos;t submit it again.{" "}
                    {receiptProblem === "failed"
                      ? "We couldn't email you a receipt."
                      : "We couldn't confirm that your receipt was emailed."}{" "}
                    {submittedApp && (
                      <>
                        Keep your reference ID: <strong>{submittedApp.id}</strong>.{" "}
                      </>
                    )}
                  </>
                ) : (
                  <>
                    We emailed a confirmation receipt with your reference ID
                    {submittedAppId ? ` (${submittedAppId})` : ""} to{" "}
                    <strong>{userEmail}</strong>.{" "}
                  </>
                )}
                You can still edit your entry before the deadline.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowSubmittedBanner(false)}
            className="cta-btn ghost sm"
          >
            Dismiss
          </button>
        </div>
      )}

      {!phoneVerified && (
        <PhoneVerificationGate
          tenantId={tenantId}
          tenantSlug={tenantSlug}
          initialPhone={initialPhoneNumber}
          title="Verify your phone to unlock applications"
          onVerified={() => {
            setPhoneVerified(true);
            router.refresh();
          }}
        />
      )}

      {finalistsCount > 1 && (
        <div
          style={{
            background: "#fef3c7",
            border: "2px solid #d97706",
            padding: 16,
            color: "#92400e",
            fontSize: 15,
          }}
        >
          <strong>Multiple finalist entries detected:</strong> Competition rules
          allow a finalist to pitch only once at the live final. Please confirm
          the single entry you will present and withdraw the other.
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          style={{
            background: "#fee2e2",
            border: "2px solid #dc2626",
            padding: "12px 16px",
            color: "#991b1b",
            fontWeight: 600,
          }}
        >
          {errorMsg}
        </div>
      )}

      {feedback && (
        <div
          role="status"
          style={{
            background: "var(--sage-soft)",
            border: "2px solid var(--green)",
            padding: "12px 16px",
            color: "var(--green-deep)",
            fontWeight: 600,
          }}
        >
          {feedback}
        </div>
      )}

      {apps.length === 0 ? (
        <div
          className="portal-card-bone"
          style={{ textAlign: "center", padding: 48 }}
        >
          <FileText
            size={36}
            color="var(--navy)"
            style={{ margin: "0 auto 12px" }}
          />
          <h2
            className="font-display"
            style={{ fontSize: 32, color: "var(--navy)", margin: "0 0 8px" }}
          >
            No applications yet
          </h2>
          <p
            style={{
              color: "var(--ink-2)",
              maxWidth: 460,
              margin: "0 auto 20px",
            }}
          >
            {phoneVerified
              ? "Ready to pitch? Start your application with a short description and a PDF deck (up to 15 slides)."
              : "Complete SMS phone verification above to unlock the application form."}
          </p>
          {phoneVerified && activeCycle?.isOpen && (
            <Link href={`/${tenantSlug}/apply`} className="cta-btn lg">
              Start Your Application →
            </Link>
          )}
        </div>
      ) : (
        <div className="one-column" style={{ gap: 18 }}>
          {apps.map((app) => {
            const withdrawCheck = canWithdrawApplication(
              app.status,
              app.cyclePhase,
              true
            );
            const finalistLocked = isFinalistActionLocked(app.cyclePhase);

            return (
              <div key={app.id} className="portal-card">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 12,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        marginBottom: 6,
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        className={STATUS_BADGE[app.status] || "portal-badge"}
                      >
                        {app.status === "alternate" && app.alternateOrder
                          ? `Alternate #${app.alternateOrder}`
                          : app.status.replace("_", " ")}
                      </span>
                      <span className="portal-badge">{app.cycleYear}</span>
                      {app.awardRank && (
                        <span className="portal-badge green">
                          Award: {app.awardRank}
                        </span>
                      )}
                      {app.isPeoplesChoiceWinner && (
                        <span className="portal-badge green">
                          People&apos;s Choice
                        </span>
                      )}
                    </div>
                    <h2
                      className="font-display"
                      style={{ fontSize: 30, color: "var(--navy)", margin: 0 }}
                    >
                      {app.businessName}
                    </h2>
                    <p
                      style={{
                        margin: "6px 0 0",
                        color: "var(--ink-2)",
                        fontSize: 15,
                      }}
                    >
                      {app.summary || "No summary added yet."}
                    </p>
                    <div
                      style={{
                        marginTop: 8,
                        fontSize: 13,
                        color: "var(--ink-3)",
                      }}
                    >
                      {app.college || "No college chosen yet"}
                      {app.initialDeckSlideCount
                        ? ` · Initial deck: ${app.initialDeckSlideCount} slides`
                        : ""}
                      {app.finalDeckSlideCount
                        ? ` · Final deck: ${app.finalDeckSlideCount} slides`
                        : ""}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {app.canEdit && (
                      <Link
                        href={`/${tenantSlug}/apply/${app.id}`}
                        className="cta-btn sm"
                      >
                        {app.status === "draft"
                          ? "Continue Draft →"
                          : "Edit Entry"}
                      </Link>
                    )}
                    {app.initialDeckUrl && (
                      <a
                        href={app.initialDeckUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cta-btn ghost sm"
                      >
                        View Deck
                      </a>
                    )}
                    {app.status === "draft" && (
                      <button
                        type="button"
                        disabled={busyId === app.id}
                        onClick={() =>
                          setConfirmModal({
                            kind: "delete",
                            appId: app.id,
                            businessName: app.businessName,
                            status: app.status,
                          })
                        }
                        className="cta-btn danger sm"
                      >
                        <Trash2 size={13} /> Delete Draft
                      </button>
                    )}
                    {withdrawCheck.ok && app.status !== "finalist" && (
                      <button
                        type="button"
                        disabled={busyId === app.id}
                        onClick={() =>
                          setConfirmModal({
                            kind: "withdraw",
                            appId: app.id,
                            businessName: app.businessName,
                            status: app.status,
                          })
                        }
                        className="cta-btn ghost sm"
                        style={{ color: "#991b1b", borderColor: "#dc2626" }}
                      >
                        Withdraw Entry
                      </button>
                    )}
                  </div>
                </div>

                {/* Alternate Standby Notice */}
                {app.status === "alternate" && (
                  <div
                    style={{
                      marginTop: 18,
                      padding: 16,
                      background: "#fef3c7",
                      border: "2px solid #d97706",
                      color: "#92400e",
                      display: "grid",
                      gap: 6,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        fontFamily: "var(--narrow)",
                        fontWeight: 700,
                        textTransform: "uppercase",
                        letterSpacing: "0.08em",
                      }}
                    >
                      <Clock size={16} />
                      Standby Alternate
                      {app.alternateOrder ? ` #${app.alternateOrder}` : ""}
                    </div>
                    <p style={{ margin: 0, fontSize: 14 }}>
                      You are on the official standby waitlist for the{" "}
                      {app.cycleYear} live final
                      {app.alternateOrder
                        ? ` (position #${app.alternateOrder})`
                        : ""}
                      . Keep your pitch deck ready — if a finalist withdraws
                      before event day, organizers will promote you and notify
                      you immediately by email.
                    </p>
                  </div>
                )}

                {/* Finalist Action Center */}
                {app.status === "finalist" && (
                  <div
                    style={{
                      marginTop: 20,
                      paddingTop: 18,
                      borderTop: "2px solid var(--green)",
                      display: "grid",
                      gap: 14,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 8,
                          color: "var(--green-deep)",
                          fontWeight: 700,
                          fontFamily: "var(--narrow)",
                          textTransform: "uppercase",
                          letterSpacing: "0.08em",
                        }}
                      >
                        <CheckCircle2 size={18} />
                        Finalist Action Center
                        {app.pitchOrder
                          ? ` · Pitch Order #${app.pitchOrder}`
                          : ""}
                      </div>
                      {finalistLocked && (
                        <span className="portal-badge amber">
                          <Lock size={12} />
                          {app.cyclePhase === "completed"
                            ? "Completed · Read-only"
                            : "Locked for Live Final"}
                        </span>
                      )}
                    </div>

                    {finalistLocked ? (
                      <div style={{ display: "grid", gap: 12 }}>
                        <div
                          style={{
                            display: "flex",
                            gap: 10,
                            flexWrap: "wrap",
                            alignItems: "center",
                          }}
                        >
                          <span
                            className={
                              app.finalistConfirmed
                                ? "portal-badge green"
                                : "portal-badge"
                            }
                          >
                            {app.finalistConfirmed
                              ? "Attendance Confirmed"
                              : "Attendance Not Confirmed"}
                          </span>
                          <span
                            style={{ fontSize: 13, color: "var(--ink-3)" }}
                          >
                            Finalist decks, video links, attendance
                            confirmations, and withdrawals are locked once the
                            live final begins.
                          </span>
                        </div>
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns:
                              "repeat(auto-fit, minmax(240px, 1fr))",
                            gap: 14,
                          }}
                        >
                          <div
                            style={{
                              border: "1px solid var(--rule)",
                              padding: 14,
                              background: "var(--bone)",
                            }}
                          >
                            <div className="portal-label">
                              Final-Draft Pitch Deck
                            </div>
                            {app.finalDeckUrl ? (
                              <a
                                href={app.finalDeckUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  color: "var(--green)",
                                  fontWeight: 700,
                                  fontSize: 14,
                                }}
                              >
                                Open final deck ({app.finalDeckSlideCount}{" "}
                                slides) →
                              </a>
                            ) : (
                              <div
                                style={{ fontSize: 13, color: "var(--ink-3)" }}
                              >
                                No separate final deck uploaded (initial deck in
                                use).
                              </div>
                            )}
                          </div>
                          <div
                            style={{
                              border: "1px solid var(--rule)",
                              padding: 14,
                              background: "var(--bone)",
                            }}
                          >
                            <div className="portal-label">
                              1-min YouTube Video
                            </div>
                            {app.youtubeVideoUrl ? (
                              <a
                                href={app.youtubeVideoUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                style={{
                                  color: "var(--green)",
                                  fontWeight: 700,
                                  fontSize: 14,
                                  wordBreak: "break-all",
                                }}
                              >
                                {app.youtubeVideoUrl}
                              </a>
                            ) : (
                              <div
                                style={{ fontSize: 13, color: "var(--ink-3)" }}
                              >
                                No video link provided.
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div
                          style={{
                            display: "flex",
                            gap: 10,
                            flexWrap: "wrap",
                            alignItems: "center",
                          }}
                        >
                          {app.finalistConfirmed ? (
                            <span className="portal-badge green">
                              Attendance Confirmed
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={busyId === app.id}
                              onClick={() => confirmFinalistSpot(app.id)}
                              className="cta-btn sm"
                            >
                              Confirm Finalist Spot
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === app.id}
                            onClick={() =>
                              setConfirmModal({
                                kind: "withdraw",
                                appId: app.id,
                                businessName: app.businessName,
                                status: app.status,
                              })
                            }
                            className="cta-btn danger sm"
                          >
                            Withdraw
                          </button>
                        </div>

                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns:
                              "repeat(auto-fit, minmax(260px, 1fr))",
                            gap: 14,
                          }}
                        >
                          <div
                            style={{
                              border: "1px solid var(--rule)",
                              padding: 14,
                              background: "var(--bone)",
                            }}
                          >
                            <label
                              className="portal-label"
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 6,
                              }}
                            >
                              <Upload size={14} /> Final-Draft Pitch Deck (PDF ≤{" "}
                              {app.cycleMaxSlides ??
                                activeCycle?.maxSlides ??
                                15}{" "}
                              slides)
                            </label>
                            <input
                              type="file"
                              accept="application/pdf"
                              disabled={busyId === app.id}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                // Cleared so that choosing the same file again starts a new upload.
                                e.target.value = "";
                                if (file) uploadFinalDeck(app.id, file);
                              }}
                            />
                            {failedDeck?.appId === app.id && (
                              <div role="alert" style={{ marginTop: 8 }}>
                                <div className="field-error-text">{failedDeck.error}</div>
                                {failedDeck.retry && (
                                  <button
                                    type="button"
                                    className="cta-btn ghost sm"
                                    style={{ marginTop: 8 }}
                                    onClick={() => uploadFinalDeck(app.id, failedDeck.retry!)}
                                  >
                                    Try {failedDeck.retry.name} again
                                  </button>
                                )}
                              </div>
                            )}
                            {app.finalDeckUrl && (
                              <div style={{ marginTop: 8, fontSize: 13 }}>
                                <a
                                  href={app.finalDeckUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{
                                    color: "var(--green)",
                                    fontWeight: 700,
                                  }}
                                >
                                  Open final deck ({app.finalDeckSlideCount}{" "}
                                  slides) →
                                </a>
                              </div>
                            )}
                          </div>

                          <div
                            style={{
                              border: "1px solid var(--rule)",
                              padding: 14,
                              background: "var(--bone)",
                            }}
                          >
                            <label
                              className="portal-label"
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 6,
                              }}
                            >
                              <Youtube size={14} /> Optional 1-min YouTube Video
                              URL
                            </label>
                            <div style={{ display: "flex", gap: 8 }}>
                              <input
                                className="portal-input"
                                placeholder="https://youtube.com/watch?v=..."
                                value={ytDrafts[app.id] ?? ""}
                                onChange={(e) =>
                                  setYtDrafts((prev) => ({
                                    ...prev,
                                    [app.id]: e.target.value,
                                  }))
                                }
                              />
                              <button
                                type="button"
                                disabled={busyId === app.id}
                                onClick={() => saveYoutube(app.id)}
                                className="cta-btn sm"
                              >
                                Save
                              </button>
                            </div>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Anonymized Screener Coaching Feedback (released after screening) */}
                {app.screenerFeedback.length > 0 && (
                  <div
                    style={{
                      marginTop: 18,
                      paddingTop: 16,
                      borderTop: "1px solid var(--rule)",
                      display: "grid",
                      gap: 10,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        color: "var(--navy)",
                        fontFamily: "var(--narrow)",
                        fontWeight: 700,
                        fontSize: 13,
                        textTransform: "uppercase",
                        letterSpacing: "0.08em",
                      }}
                    >
                      <MessageSquareQuote size={16} color="var(--green)" />
                      Screener Coaching Feedback (Anonymous)
                    </div>
                    <div style={{ display: "grid", gap: 10 }}>
                      {app.screenerFeedback.map((note, idx) => (
                        <div
                          key={idx}
                          style={{
                            background: "var(--bone)",
                            borderLeft: "4px solid var(--navy)",
                            padding: "12px 14px",
                            fontSize: 14,
                            color: "var(--ink-2)",
                          }}
                        >
                          <div
                            style={{
                              fontFamily: "var(--narrow)",
                              fontWeight: 700,
                              fontSize: 11,
                              textTransform: "uppercase",
                              letterSpacing: "0.1em",
                              color: "var(--ink-3)",
                              marginBottom: 4,
                            }}
                          >
                            Reviewer {idx + 1}
                          </div>
                          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                            {note}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Confirmation Dialog for Delete Draft and Withdraw */}
      {confirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-modal-title"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 100,
            background: "rgba(14, 29, 44, 0.65)",
            display: "grid",
            placeItems: "center",
            padding: 20,
          }}
        >
          <div
            className="portal-card"
            style={{ maxWidth: 460, width: "100%", display: "grid", gap: 16 }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, color: "#991b1b" }}>
              <AlertTriangle size={22} />
              <h2
                id="confirm-modal-title"
                className="font-display"
                style={{ fontSize: 28, margin: 0, color: "var(--navy)" }}
              >
                {confirmModal.kind === "delete"
                  ? "Delete Draft?"
                  : "Withdraw Application?"}
              </h2>
            </div>
            <p style={{ margin: 0, color: "var(--ink-2)", fontSize: 15 }}>
              {confirmModal.kind === "delete" ? (
                <>
                  Are you sure you want to permanently delete the draft{" "}
                  <strong>{confirmModal.businessName}</strong>? This action
                  cannot be undone.
                </>
              ) : confirmModal.status === "finalist" ? (
                <>
                  Are you sure you want to withdraw{" "}
                  <strong>{confirmModal.businessName}</strong> from the live
                  final? Your finalist spot will be forfeited and offered to the
                  next alternate. This cannot be undone.
                </>
              ) : (
                <>
                  Are you sure you want to withdraw{" "}
                  <strong>{confirmModal.businessName}</strong> from this
                  competition cycle? This cannot be undone.
                </>
              )}
            </p>
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <button
                type="button"
                disabled={busyId === confirmModal.appId}
                onClick={() => setConfirmModal(null)}
                className="cta-btn ghost sm"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === confirmModal.appId}
                onClick={() =>
                  confirmModal.kind === "delete"
                    ? executeDeleteDraft(confirmModal.appId)
                    : executeWithdraw(confirmModal.appId)
                }
                className="cta-btn danger sm"
              >
                {busyId === confirmModal.appId
                  ? "Working..."
                  : confirmModal.kind === "delete"
                  ? "Yes, Delete Draft"
                  : "Yes, Withdraw Entry"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
