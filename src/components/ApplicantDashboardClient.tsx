"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileText, Lock, Upload, Youtube } from "lucide-react";
import { PhoneVerificationGate } from "@/components/PhoneVerificationGate";
import { isFinalistActionLocked } from "@/lib/domain/cycle";

interface AppSummary {
  id: string;
  businessName: string;
  summary: string;
  college: string;
  status: string;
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
}

interface Props {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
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

  const finalistsCount = apps.filter(
    (a) => a.status === "finalist" && activeCycle && a.cycleYear === activeCycle.year
  ).length;

  async function finalistAction(appId: string, action: "confirm" | "withdraw") {
    setBusyId(appId);
    setFeedback(null);
    const r = await fetch(`/api/tenants/${tenantSlug}/applications/${appId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ finalistAction: action }),
    });
    const data = await r.json();
    setBusyId(null);
    if (!r.ok) {
      setFeedback(data.error || "Action failed.");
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
    setFeedback(
      action === "confirm"
        ? "Your finalist spot is confirmed!"
        : "Application withdrawn."
    );
  }

  async function uploadFinalDeck(appId: string, file: File) {
    setBusyId(appId);
    setFeedback(null);
    const fd = new FormData();
    fd.append("kind", "final");
    fd.append("file", file);
    const r = await fetch(
      `/api/tenants/${tenantSlug}/applications/${appId}/deck`,
      { method: "POST", body: fd }
    );
    const data = await r.json();
    setBusyId(null);
    if (!r.ok) {
      setFeedback(data.error || "Upload failed.");
      return;
    }
    setApps((prev) =>
      prev.map((a) =>
        a.id === appId
          ? {
              ...a,
              finalDeckUrl: data.url,
              finalDeckSlideCount: data.slideCount,
            }
          : a
      )
    );
    setFeedback(`Final deck uploaded (${data.slideCount} slides).`);
  }

  async function saveYoutube(appId: string) {
    setBusyId(appId);
    setFeedback(null);
    const r = await fetch(`/api/tenants/${tenantSlug}/applications/${appId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ youtubeVideoUrl: ytDrafts[appId] || null }),
    });
    const data = await r.json();
    setBusyId(null);
    if (!r.ok) {
      setFeedback(data.error || "Could not save video link.");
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
    <main style={{ maxWidth: 1080, margin: "36px auto", padding: "0 24px", display: "grid", gap: 24 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap" }}>
        <div>
          <div className="mono-tag">{tenantName}</div>
          <h1 className="font-display" style={{ fontSize: 48, lineHeight: 0.95, color: "var(--navy)", margin: "6px 0" }}>
            Applicant Dashboard
          </h1>
          <p style={{ margin: 0, color: "var(--ink-2)" }}>
            Track your entries across competition cycles, upload decks, and confirm finalist participation.
          </p>
        </div>
        {phoneVerified && activeCycle?.isOpen && (
          <Link href={`/${tenantSlug}/apply`} className="cta-btn lg">
            + New Application
          </Link>
        )}
      </div>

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
        <div style={{ background: "#fef3c7", border: "2px solid #d97706", padding: 16, color: "#92400e", fontSize: 15 }}>
          <strong>Multiple finalist entries detected:</strong> Competition rules allow a finalist to pitch only once at the live final. Please confirm the single entry you will present and withdraw the other.
        </div>
      )}

      {feedback && (
        <div style={{ background: "var(--sage-soft)", border: "2px solid var(--green)", padding: "12px 16px", color: "var(--green-deep)", fontWeight: 600 }}>
          {feedback}
        </div>
      )}

      {apps.length === 0 ? (
        <div className="portal-card-bone" style={{ textAlign: "center", padding: 48 }}>
          <FileText size={36} color="var(--navy)" style={{ margin: "0 auto 12px" }} />
          <h2 className="font-display" style={{ fontSize: 32, color: "var(--navy)", margin: "0 0 8px" }}>
            No applications yet
          </h2>
          <p style={{ color: "var(--ink-2)", maxWidth: 460, margin: "0 auto 20px" }}>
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
        <div style={{ display: "grid", gap: 18 }}>
          {apps.map((app) => (
            <div key={app.id} className="portal-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
                    <span className={STATUS_BADGE[app.status] || "portal-badge"}>
                      {app.status.replace("_", " ")}
                    </span>
                    <span className="portal-badge">{app.cycleYear}</span>
                    {app.awardRank && (
                      <span className="portal-badge green">Award: {app.awardRank}</span>
                    )}
                    {app.isPeoplesChoiceWinner && (
                      <span className="portal-badge green">People&apos;s Choice</span>
                    )}
                  </div>
                  <h2 className="font-display" style={{ fontSize: 30, color: "var(--navy)", margin: 0 }}>
                    {app.businessName}
                  </h2>
                  <p style={{ margin: "6px 0 0", color: "var(--ink-2)", fontSize: 15 }}>
                    {app.summary || "No summary added yet."}
                  </p>
                  <div style={{ marginTop: 8, fontSize: 13, color: "var(--ink-3)" }}>
                    {app.college}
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
                    <Link href={`/${tenantSlug}/apply/${app.id}`} className="cta-btn sm">
                      {app.status === "draft" ? "Continue Draft →" : "Edit Entry"}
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
                </div>
              </div>

              {app.status === "finalist" && (() => {
                const finalistLocked = isFinalistActionLocked(app.cyclePhase);
                return (
                <div
                  style={{
                    marginTop: 20,
                    paddingTop: 18,
                    borderTop: "2px solid var(--green)",
                    display: "grid",
                    gap: 14,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--green-deep)", fontWeight: 700, fontFamily: "var(--narrow)", textTransform: "uppercase", letterSpacing: "0.08em" }}>
                      <CheckCircle2 size={18} />
                      Finalist Action Center
                      {app.pitchOrder ? ` · Pitch Order #${app.pitchOrder}` : ""}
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
                      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                        <span className={app.finalistConfirmed ? "portal-badge green" : "portal-badge"}>
                          {app.finalistConfirmed ? "Attendance Confirmed" : "Attendance Not Confirmed"}
                        </span>
                        <span style={{ fontSize: 13, color: "var(--ink-3)" }}>
                          Finalist decks, video links, attendance confirmations, and withdrawals are locked once the live final begins.
                        </span>
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
                        <div style={{ border: "1px solid var(--rule)", padding: 14, background: "var(--bone)" }}>
                          <div className="portal-label">Final-Draft Pitch Deck</div>
                          {app.finalDeckUrl ? (
                            <a href={app.finalDeckUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--green)", fontWeight: 700, fontSize: 14 }}>
                              Open final deck ({app.finalDeckSlideCount} slides) →
                            </a>
                          ) : (
                            <div style={{ fontSize: 13, color: "var(--ink-3)" }}>
                              No separate final deck uploaded (initial deck in use).
                            </div>
                          )}
                        </div>
                        <div style={{ border: "1px solid var(--rule)", padding: 14, background: "var(--bone)" }}>
                          <div className="portal-label">1-min YouTube Video</div>
                          {app.youtubeVideoUrl ? (
                            <a href={app.youtubeVideoUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--green)", fontWeight: 700, fontSize: 14, wordBreak: "break-all" }}>
                              {app.youtubeVideoUrl}
                            </a>
                          ) : (
                            <div style={{ fontSize: 13, color: "var(--ink-3)" }}>
                              No video link provided.
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                        {app.finalistConfirmed ? (
                          <span className="portal-badge green">Attendance Confirmed</span>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === app.id}
                            onClick={() => finalistAction(app.id, "confirm")}
                            className="cta-btn sm"
                          >
                            Confirm Finalist Spot
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === app.id}
                          onClick={() => finalistAction(app.id, "withdraw")}
                          className="cta-btn danger sm"
                        >
                          Withdraw
                        </button>
                      </div>

                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14 }}>
                        <div style={{ border: "1px solid var(--rule)", padding: 14, background: "var(--bone)" }}>
                          <label className="portal-label" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <Upload size={14} /> Final-Draft Pitch Deck (PDF ≤ {app.cycleMaxSlides ?? activeCycle?.maxSlides ?? 15} slides)
                          </label>
                          <input
                            type="file"
                            accept="application/pdf"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) uploadFinalDeck(app.id, file);
                            }}
                          />
                          {app.finalDeckUrl && (
                            <div style={{ marginTop: 8, fontSize: 13 }}>
                              <a href={app.finalDeckUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--green)", fontWeight: 700 }}>
                                Open final deck ({app.finalDeckSlideCount} slides) →
                              </a>
                            </div>
                          )}
                        </div>

                        <div style={{ border: "1px solid var(--rule)", padding: 14, background: "var(--bone)" }}>
                          <label className="portal-label" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <Youtube size={14} /> Optional 1-min YouTube Video URL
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
                );
              })()}
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
