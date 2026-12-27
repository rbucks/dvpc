"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Plus, Trash2, Upload } from "lucide-react";
import { PhoneVerificationGate } from "@/components/PhoneVerificationGate";
import { STILL_CHECKING, uploadDeck } from "@/lib/upload-deck";
import {
  DESCRIPTION_MAX_LENGTH,
  RATIONALE_MAX_LENGTH,
  SUMMARY_MAX_LENGTH,
  validateApplicationSubmission,
} from "@/lib/domain/application";

interface TeamMemberInput {
  fullName: string;
  email: string;
  college: string;
  isLead: boolean;
}

interface InitialAppData {
  id: string;
  businessName: string;
  summary: string;
  ideaDescription: string;
  rationale: string;
  college: string;
  enrollmentType: "credit" | "dual_enrollment" | "non_credit";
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
  status: string;
  members: TeamMemberInput[];
}

interface Props {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  colleges: string[];
  deckTemplateUrl: string;
  requirePhoneVerification: boolean;
  initialPhoneVerified: boolean;
  initialPhoneNumber: string | null;
  user: {
    name: string;
    email: string;
    enrollmentType?: string | null;
  };
  cycle: {
    year: number;
    phase: string;
    maxSlides: number;
    maxTeamSize: number;
    existingBusinessCapUsd: number;
    deadlineLabel: string;
  };
  initialApp?: InitialAppData | null;
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function counterClass(len: number, max: number): string {
  if (len >= max) return "char-counter at-limit";
  if (len >= max * 0.9) return "char-counter near-limit";
  return "char-counter";
}

/** The colleges, after whatever else is chosen now: nothing yet, or one no longer offered. */
function CollegeOptions({ colleges, chosen }: { colleges: string[]; chosen: string }) {
  return (
    <>
      {!colleges.includes(chosen) && (
        <option value={chosen}>{chosen || "Choose a college"}</option>
      )}
      {colleges.map((c) => (
        <option key={c}>{c}</option>
      ))}
    </>
  );
}

export function ApplicationFormClient({
  tenantId,
  tenantSlug,
  tenantName,
  colleges,
  deckTemplateUrl,
  requirePhoneVerification,
  initialPhoneVerified,
  initialPhoneNumber,
  user,
  cycle,
  initialApp,
}: Props) {
  const router = useRouter();
  const [phoneVerified, setPhoneVerified] = useState(
    !requirePhoneVerification || initialPhoneVerified
  );
  const [appId, setAppId] = useState<string | null>(initialApp?.id ?? null);
  const [appStatus, setAppStatus] = useState<string>(
    initialApp?.status ?? "draft"
  );
  const [businessName, setBusinessName] = useState(
    initialApp?.businessName ?? ""
  );
  const [summary, setSummary] = useState(initialApp?.summary ?? "");
  const [ideaDescription, setIdeaDescription] = useState(
    initialApp?.ideaDescription ?? ""
  );
  const [rationale, setRationale] = useState(initialApp?.rationale ?? "");
  // Nobody's college is chosen for them. The school on the account is another list.
  const onlyCollege = colleges.length === 1 ? colleges[0] : "";
  const [college, setCollege] = useState(
    initialApp?.college || onlyCollege
  );
  const [enrollmentType, setEnrollmentType] = useState<
    "credit" | "dual_enrollment" | "non_credit"
  >(
    initialApp?.enrollmentType ||
      (user.enrollmentType as "credit" | "dual_enrollment" | "non_credit") ||
      "credit"
  );
  const [courseEnrolledConfirmed, setCourseEnrolledConfirmed] = useState(
    initialApp?.courseEnrolledConfirmed ?? false
  );
  const [isExistingBusiness, setIsExistingBusiness] = useState(
    initialApp?.isExistingBusiness ?? false
  );
  const [underRevenueCapConfirmed, setUnderRevenueCapConfirmed] = useState(
    initialApp?.underRevenueCapConfirmed ?? false
  );
  const [isRepeatEntrant, setIsRepeatEntrant] = useState(
    initialApp?.isRepeatEntrant ?? false
  );
  const [newConceptConfirmed, setNewConceptConfirmed] = useState(
    initialApp?.newConceptConfirmed ?? false
  );
  const [ipAgreementConfirmed, setIpAgreementConfirmed] = useState(
    initialApp?.ipAgreementConfirmed ?? false
  );
  const [externalDeckUrl, setExternalDeckUrl] = useState(
    initialApp?.externalDeckUrl ?? ""
  );
  const [deckUrl, setDeckUrl] = useState<string | null>(
    initialApp?.initialDeckUrl ?? null
  );
  const [deckFilename, setDeckFilename] = useState<string | null>(
    initialApp?.initialDeckFilename ?? null
  );
  const [deckSlides, setDeckSlides] = useState<number | null>(
    initialApp?.initialDeckSlideCount ?? null
  );
  const [members, setMembers] = useState<TeamMemberInput[]>(
    initialApp?.members?.length
      ? initialApp.members
      : [
          {
            fullName: user.name,
            email: user.email,
            college: onlyCollege,
            isLead: true,
          },
        ]
  );

  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [failedDeck, setFailedDeck] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const isAlreadySubmitted = appStatus === "submitted";

  function clearFieldError(key: string) {
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }

  function validateClientFields(submit: boolean): Record<string, string> {
    const errs: Record<string, string> = {};

    if (!businessName.trim()) {
      errs.businessName = "Business or project name is required.";
    }
    if (summary.length > SUMMARY_MAX_LENGTH) {
      errs.summary = `Summary must be ${SUMMARY_MAX_LENGTH} characters or fewer.`;
    }
    if (ideaDescription.length > DESCRIPTION_MAX_LENGTH) {
      errs.ideaDescription = `Description must be ${DESCRIPTION_MAX_LENGTH.toLocaleString()} characters or fewer.`;
    }
    if (rationale.length > RATIONALE_MAX_LENGTH) {
      errs.rationale = `Rationale must be ${RATIONALE_MAX_LENGTH.toLocaleString()} characters or fewer.`;
    }
    if (externalDeckUrl.trim()) {
      try {
        const u = new URL(externalDeckUrl.trim());
        if (!["http:", "https:"].includes(u.protocol)) throw new Error("bad");
      } catch {
        errs.externalDeckUrl =
          "External deck link must start with https:// or http://";
      }
    }

    members.forEach((m, idx) => {
      if (!m.fullName.trim()) {
        errs[`members.${idx}.fullName`] = "Member name is required.";
      }
      if (!m.email.trim() || !SIMPLE_EMAIL_RE.test(m.email.trim())) {
        errs[`members.${idx}.email`] = "Enter a valid email address.";
      }
    });

    if (submit || isAlreadySubmitted) {
      const subCheck = validateApplicationSubmission({
        businessName,
        summary,
        ideaDescription,
        rationale,
        college,
        courseEnrolledConfirmed,
        isExistingBusiness,
        underRevenueCapConfirmed,
        isRepeatEntrant,
        newConceptConfirmed,
        ipAgreementConfirmed,
        initialDeckUrl: deckUrl,
        externalDeckUrl: externalDeckUrl.trim() || null,
        maxSlides: cycle.maxSlides,
        existingBusinessCapUsd: cycle.existingBusinessCapUsd,
      });
      if (!subCheck.ok) {
        Object.assign(errs, subCheck.fieldErrors);
      }
    }

    return errs;
  }

  async function saveApplication(submit: boolean): Promise<string | null> {
    setError(null);
    setStatusMsg(null);

    const clientErrs = validateClientFields(submit);
    if (Object.keys(clientErrs).length > 0) {
      setFieldErrors(clientErrs);
      setError(
        Object.values(clientErrs)[0] ||
          "Please fix the highlighted fields below."
      );
      return null;
    }

    setFieldErrors({});
    setSaving(true);
    try {
      const payload = {
        businessName,
        summary,
        ideaDescription,
        rationale,
        college,
        enrollmentType,
        courseEnrolledConfirmed,
        isExistingBusiness,
        underRevenueCapConfirmed,
        isRepeatEntrant,
        newConceptConfirmed,
        ipAgreementConfirmed,
        externalDeckUrl: externalDeckUrl.trim() || null,
        members,
        submit,
      };

      const res = appId
        ? await fetch(`/api/tenants/${tenantSlug}/applications/${appId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch(`/api/tenants/${tenantSlug}/applications`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });

      const data = await res.json();
      if (!res.ok) {
        if (data.code === "PHONE_VERIFICATION_REQUIRED") {
          setPhoneVerified(false);
        }
        if (data.fieldErrors && typeof data.fieldErrors === "object") {
          setFieldErrors(data.fieldErrors);
        }
        setError(data.error || "Could not save application.");
        return null;
      }

      const id = data.application.id;
      setAppId(id);
      setAppStatus(data.application.status);

      if (submit) {
        router.push(
          `/${tenantSlug}/dashboard?submitted=1&app=${encodeURIComponent(id)}${
            data.receipt && data.receipt !== "sent" ? `&receipt=${data.receipt}` : ""
          }`
        );
        router.refresh();
      } else {
        setStatusMsg(isAlreadySubmitted ? "Changes saved." : "Draft saved.");
      }
      return id;
    } catch {
      setError("Network error while saving.");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function handleDeckUpload(file: File) {
    setError(null);
    setStatusMsg(null);
    clearFieldError("deck");
    setFailedDeck(null);

    if (!businessName.trim()) {
      setFieldErrors((prev) => ({
        ...prev,
        businessName:
          "Enter a business name first so we can save your draft and attach your PDF.",
      }));
      setError(
        "Enter a business name first so we can save your draft and attach your PDF."
      );
      return;
    }

    let currentId = appId;
    if (!currentId) {
      currentId = await saveApplication(false);
      if (!currentId) return;
    }

    setUploading(true);
    const result = await uploadDeck(tenantSlug, currentId, "initial", file, () =>
      setStatusMsg(STILL_CHECKING)
    );
    setUploading(false);
    setStatusMsg(null);
    if (!result.ok) {
      setFailedDeck(result.canRetry ? file : null);
      setFieldErrors((prev) => ({ ...prev, deck: result.error }));
      setError(result.error);
      return;
    }
    setDeckUrl(result.url);
    setDeckFilename(result.filename);
    setDeckSlides(result.slideCount);
    setStatusMsg(
      `Deck uploaded: ${result.filename} (${result.slideCount} / ${cycle.maxSlides} slides ✓)`
    );
  }

  if (!phoneVerified) {
    return (
      <main
        style={{
          maxWidth: 680,
          margin: "48px auto",
          padding: "0 20px",
          display: "grid",
          justifyItems: "center",
          gap: 20,
        }}
      >
        <div style={{ textAlign: "center" }}>
          <div className="mono-tag">
            {tenantName} · {cycle.year}
          </div>
          <h1
            className="font-display"
            style={{
              fontSize: 44,
              lineHeight: 0.95,
              color: "var(--navy)",
              margin: "6px 0",
            }}
          >
            One quick step before you apply
          </h1>
        </div>
        <PhoneVerificationGate
          tenantId={tenantId}
          tenantSlug={tenantSlug}
          initialPhone={initialPhoneNumber}
          onVerified={() => {
            setPhoneVerified(true);
            router.refresh();
          }}
        />
      </main>
    );
  }

  return (
    <main style={{ maxWidth: 880, margin: "36px auto 80px", padding: "0 24px", overflowWrap: "break-word" }}>
      <div style={{ marginBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div className="mono-tag">
            {tenantName} · {cycle.year} Application
          </div>
          {isAlreadySubmitted && (
            <span className="portal-badge navy">Submitted · Editing before deadline</span>
          )}
        </div>
        <h1
          className="font-display"
          style={{
            fontSize: 48,
            lineHeight: 0.95,
            color: "var(--navy)",
            margin: "6px 0",
          }}
        >
          {isAlreadySubmitted
            ? "Edit Submitted Application"
            : appId
            ? "Edit Application Draft"
            : "Submit Your Idea"}
        </h1>
        <p style={{ margin: 0, color: "var(--ink-2)" }}>
          Deadline: <strong>{cycle.deadlineLabel}</strong>. Fields marked{" "}
          <strong>*</strong> are required to submit. Need a starting point?{" "}
          <a
            href={deckTemplateUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "var(--green)", fontWeight: 700 }}
          >
            Open the 10-slide pitch deck template →
          </a>
        </p>
      </div>

      {error && (
        <div
          role="alert"
          style={{
            background: "#fee2e2",
            border: "2px solid #dc2626",
            color: "#991b1b",
            padding: "12px 16px",
            marginBottom: 20,
            fontSize: 15,
            fontWeight: 600,
          }}
        >
          {error}
        </div>
      )}
      {statusMsg && (
        <div
          role="status"
          style={{
            background: "var(--sage-soft)",
            border: "2px solid var(--green)",
            color: "var(--green-deep)",
            padding: "12px 16px",
            marginBottom: 20,
            fontSize: 15,
            fontWeight: 600,
          }}
        >
          {statusMsg}
        </div>
      )}

      <div className="one-column" style={{ gap: 24 }}>
        {/* 1. Idea */}
        <section className="portal-card one-column" style={{ gap: 16 }}>
          <h2
            className="font-display"
            style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}
          >
            1. The Business Idea
          </h2>
          <div>
            <label htmlFor="biz-name" className="portal-label">
              Business / Project Name *
            </label>
            <input
              id="biz-name"
              className={`portal-input${fieldErrors.businessName ? " portal-input-error" : ""}`}
              required
              maxLength={160}
              value={businessName}
              onChange={(e) => {
                setBusinessName(e.target.value);
                clearFieldError("businessName");
              }}
              placeholder="e.g., Delta Grounds Coffee Cart"
            />
            {fieldErrors.businessName && (
              <div className="field-error-text">{fieldErrors.businessName}</div>
            )}
          </div>

          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "baseline",
                gap: 8,
              }}
            >
              <label htmlFor="biz-summary" className="portal-label">
                One-sentence summary *
              </label>
              <span className={counterClass(summary.length, SUMMARY_MAX_LENGTH)}>
                {summary.length} / {SUMMARY_MAX_LENGTH}
              </span>
            </div>
            <input
              id="biz-summary"
              className={`portal-input${fieldErrors.summary ? " portal-input-error" : ""}`}
              maxLength={SUMMARY_MAX_LENGTH}
              value={summary}
              onChange={(e) => {
                setSummary(e.target.value);
                clearFieldError("summary");
              }}
              placeholder="What do you sell, who is it for, and why does it matter?"
            />
            {fieldErrors.summary && (
              <div className="field-error-text">{fieldErrors.summary}</div>
            )}
          </div>

          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "baseline",
                gap: 8,
              }}
            >
              <label htmlFor="biz-desc" className="portal-label">
                Full description of business idea *
              </label>
              <span
                className={counterClass(
                  ideaDescription.length,
                  DESCRIPTION_MAX_LENGTH
                )}
              >
                {ideaDescription.length.toLocaleString()} /{" "}
                {DESCRIPTION_MAX_LENGTH.toLocaleString()}
              </span>
            </div>
            <textarea
              id="biz-desc"
              className={`portal-textarea${fieldErrors.ideaDescription ? " portal-input-error" : ""}`}
              rows={5}
              maxLength={DESCRIPTION_MAX_LENGTH}
              value={ideaDescription}
              onChange={(e) => {
                setIdeaDescription(e.target.value);
                clearFieldError("ideaDescription");
              }}
              placeholder="Explain the problem, your product/service, customers, and feasibility."
            />
            {fieldErrors.ideaDescription && (
              <div className="field-error-text">
                {fieldErrors.ideaDescription}
              </div>
            )}
          </div>

          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "baseline",
                gap: 8,
              }}
            >
              <label htmlFor="biz-rationale" className="portal-label">
                Rationale &amp; supporting information (optional)
              </label>
              <span
                className={counterClass(rationale.length, RATIONALE_MAX_LENGTH)}
              >
                {rationale.length.toLocaleString()} /{" "}
                {RATIONALE_MAX_LENGTH.toLocaleString()}
              </span>
            </div>
            <textarea
              id="biz-rationale"
              className={`portal-textarea${fieldErrors.rationale ? " portal-input-error" : ""}`}
              rows={4}
              maxLength={RATIONALE_MAX_LENGTH}
              value={rationale}
              onChange={(e) => {
                setRationale(e.target.value);
                clearFieldError("rationale");
              }}
              placeholder="Share customer interviews, surveys, waitlist numbers, quotes, or research."
            />
            {fieldErrors.rationale && (
              <div className="field-error-text">{fieldErrors.rationale}</div>
            )}
          </div>
        </section>

        {/* 2. Pitch Deck */}
        <section className="portal-card one-column" style={{ gap: 16 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <h2
              className="font-display"
              style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}
            >
              2. Pitch Deck * (Max {cycle.maxSlides} Slides)
            </h2>
            <span className={deckUrl ? "portal-badge green" : "portal-badge amber"}>
              {deckUrl ? "PDF Verified" : "PDF Required to Submit"}
            </span>
          </div>
          <div
            style={{
              border: `2px dashed ${fieldErrors.deck ? "#dc2626" : "var(--navy)"}`,
              background: fieldErrors.deck ? "#fef2f2" : "var(--bone)",
              padding: 20,
            }}
          >
            <label
              htmlFor="deck-pdf"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                cursor: "pointer",
                fontWeight: 700,
                color: "var(--navy)",
              }}
            >
              <Upload size={22} color="var(--green)" />
              <span>
                {uploading
                  ? "Uploading & checking slide count..."
                  : deckUrl
                  ? "Replace PDF Pitch Deck"
                  : "Upload PDF Pitch Deck *"}
              </span>
            </label>
            <input
              id="deck-pdf"
              type="file"
              accept="application/pdf"
              style={{ marginTop: 10, maxWidth: "100%" }}
              disabled={uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                // Cleared so that choosing the same file again starts a new upload.
                e.target.value = "";
                if (file) handleDeckUpload(file);
              }}
            />
            <div style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 8 }}>
              Required to submit: upload a PDF with no more than{" "}
              {cycle.maxSlides} slides (max 20 MB). Uploading automatically
              creates your draft if not saved yet.
            </div>
            {deckUrl && (
              <div
                style={{
                  marginTop: 12,
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  color: "var(--green-deep)",
                  fontWeight: 700,
                  flexWrap: "wrap",
                }}
              >
                <CheckCircle2 size={18} />
                <a
                  href={deckUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: "var(--green-deep)", minWidth: 0 }}
                >
                  {deckFilename || "Uploaded deck"}
                </a>
                {deckSlides !== null && (
                  <span className="portal-badge green">
                    {deckSlides} / {cycle.maxSlides} slides
                  </span>
                )}
              </div>
            )}
            {fieldErrors.deck && (
              <div className="field-error-text">{fieldErrors.deck}</div>
            )}
            {failedDeck && !uploading && (
              <button
                type="button"
                className="cta-btn ghost sm"
                style={{ marginTop: 10, maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" }}
                onClick={() => handleDeckUpload(failedDeck)}
              >
                Try {failedDeck.name} again
              </button>
            )}
          </div>
          <div>
            <label htmlFor="ext-deck" className="portal-label">
              Optional backup link (Google Slides / Canva / PowerPoint)
            </label>
            <input
              id="ext-deck"
              type="url"
              className={`portal-input${fieldErrors.externalDeckUrl ? " portal-input-error" : ""}`}
              placeholder="https://docs.google.com/presentation/..."
              value={externalDeckUrl}
              onChange={(e) => {
                setExternalDeckUrl(e.target.value);
                clearFieldError("externalDeckUrl");
              }}
            />
            <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 4 }}>
              Optional companion link only — does not replace the required PDF
              upload above.
            </div>
            {fieldErrors.externalDeckUrl && (
              <div className="field-error-text">
                {fieldErrors.externalDeckUrl}
              </div>
            )}
          </div>
        </section>

        {/* 3. Team */}
        <section className="portal-card one-column" style={{ gap: 14 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <h2
              className="font-display"
              style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}
            >
              3. Team Roster ({members.length} / {cycle.maxTeamSize})
            </h2>
            {members.length < cycle.maxTeamSize && (
              <button
                type="button"
                className="cta-btn ghost sm"
                onClick={() =>
                  setMembers([
                    ...members,
                    { fullName: "", email: "", college, isLead: false },
                  ])
                }
              >
                <Plus size={14} /> Add Member
              </button>
            )}
          </div>
          <p style={{ margin: 0, fontSize: 14, color: "var(--ink-3)" }}>
            Solo founders welcome. List every teammate — only listed members may
            present on stage.
          </p>
          {members.map((m, i) => {
            const nameErr = fieldErrors[`members.${i}.fullName`];
            const emailErr = fieldErrors[`members.${i}.email`];
            return (
              <div key={i} className="team-member-row">
                <div>
                  <label className="portal-label">
                    {m.isLead ? "Lead Name *" : "Member Name *"}
                  </label>
                  <input
                    className={`portal-input${nameErr ? " portal-input-error" : ""}`}
                    value={m.fullName}
                    onChange={(e) => {
                      const next = [...members];
                      next[i] = { ...m, fullName: e.target.value };
                      setMembers(next);
                      clearFieldError(`members.${i}.fullName`);
                    }}
                  />
                  {nameErr && <div className="field-error-text">{nameErr}</div>}
                </div>
                <div>
                  <label className="portal-label">Email *</label>
                  <input
                    className={`portal-input${emailErr ? " portal-input-error" : ""}`}
                    type="email"
                    value={m.email}
                    onChange={(e) => {
                      const next = [...members];
                      next[i] = { ...m, email: e.target.value };
                      setMembers(next);
                      clearFieldError(`members.${i}.email`);
                    }}
                  />
                  {emailErr && (
                    <div className="field-error-text">{emailErr}</div>
                  )}
                </div>
                <div>
                  <label className="portal-label">College</label>
                  <select
                    className="portal-select"
                    value={m.college}
                    onChange={(e) => {
                      const next = [...members];
                      next[i] = { ...m, college: e.target.value };
                      setMembers(next);
                    }}
                  >
                    <CollegeOptions colleges={colleges} chosen={m.college} />
                  </select>
                </div>
                {!m.isLead ? (
                  <button
                    type="button"
                    aria-label="Remove member"
                    onClick={() =>
                      setMembers(members.filter((_, idx) => idx !== i))
                    }
                    style={{
                      height: 44,
                      width: 44,
                      border: "2px solid var(--rule)",
                      background: "#fff",
                      cursor: "pointer",
                      display: "grid",
                      placeItems: "center",
                      color: "#991b1b",
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                ) : (
                  <div style={{ width: 44 }} />
                )}
              </div>
            );
          })}
        </section>

        {/* 4. Eligibility & Rules */}
        <section className="portal-card one-column" style={{ gap: 14 }}>
          <h2
            className="font-display"
            style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}
          >
            4. Eligibility &amp; Attestations
          </h2>
          <div className="portal-two-col">
            <div>
              <label htmlFor="lead-college" className="portal-label">
                Lead applicant college *
              </label>
              <select
                id="lead-college"
                className={`portal-select${fieldErrors.college ? " portal-input-error" : ""}`}
                value={college}
                onChange={(e) => {
                  const next = e.target.value;
                  setCollege(next);
                  // The lead's own line on the roster follows, and so does an empty one.
                  setMembers((all) =>
                    all.map((m) =>
                      !m.college || (m.isLead && m.college === college) ? { ...m, college: next } : m
                    )
                  );
                  clearFieldError("college");
                }}
              >
                <CollegeOptions colleges={colleges} chosen={college} />
              </select>
              {fieldErrors.college && (
                <div className="field-error-text">{fieldErrors.college}</div>
              )}
            </div>
            <div>
              <label className="portal-label">Enrollment type *</label>
              <select
                className="portal-select"
                value={enrollmentType}
                onChange={(e) =>
                  setEnrollmentType(
                    e.target.value as
                      | "credit"
                      | "dual_enrollment"
                      | "non_credit"
                  )
                }
              >
                <option value="credit">Credit student</option>
                <option value="dual_enrollment">
                  Dual-enrolled high school
                </option>
                <option value="non_credit">
                  Non-credit Community Education
                </option>
              </select>
            </div>
          </div>

          <div>
            <label
              style={{
                display: "flex",
                gap: 10,
                alignItems: "flex-start",
                fontSize: 15,
              }}
            >
              <input
                type="checkbox"
                checked={courseEnrolledConfirmed}
                onChange={(e) => {
                  setCourseEnrolledConfirmed(e.target.checked);
                  clearFieldError("courseEnrolledConfirmed");
                }}
                style={{ marginTop: 4 }}
              />
              <span>
                I confirm I am currently enrolled in at least one eligible
                course (credit or non-credit Community Education). *
              </span>
            </label>
            {fieldErrors.courseEnrolledConfirmed && (
              <div className="field-error-text">
                {fieldErrors.courseEnrolledConfirmed}
              </div>
            )}
          </div>

          <label
            style={{
              display: "flex",
              gap: 10,
              alignItems: "flex-start",
              fontSize: 15,
            }}
          >
            <input
              type="checkbox"
              checked={isExistingBusiness}
              onChange={(e) => setIsExistingBusiness(e.target.checked)}
              style={{ marginTop: 4 }}
            />
            <span>This is an existing operating business.</span>
          </label>

          {isExistingBusiness && (
            <div style={{ marginLeft: 24 }}>
              <label
                style={{
                  display: "flex",
                  gap: 10,
                  alignItems: "flex-start",
                  fontSize: 15,
                }}
              >
                <input
                  type="checkbox"
                  checked={underRevenueCapConfirmed}
                  onChange={(e) => {
                    setUnderRevenueCapConfirmed(e.target.checked);
                    clearFieldError("underRevenueCapConfirmed");
                  }}
                  style={{ marginTop: 4 }}
                />
                <span>
                  I confirm total assets or annual revenue are under $
                  {cycle.existingBusinessCapUsd.toLocaleString()}. *
                </span>
              </label>
              {fieldErrors.underRevenueCapConfirmed && (
                <div className="field-error-text">
                  {fieldErrors.underRevenueCapConfirmed}
                </div>
              )}
            </div>
          )}

          <label
            style={{
              display: "flex",
              gap: 10,
              alignItems: "flex-start",
              fontSize: 15,
            }}
          >
            <input
              type="checkbox"
              checked={isRepeatEntrant}
              onChange={(e) => setIsRepeatEntrant(e.target.checked)}
              style={{ marginTop: 4 }}
            />
            <span>I entered this pitch competition in a previous year.</span>
          </label>

          {isRepeatEntrant && (
            <div style={{ marginLeft: 24 }}>
              <label
                style={{
                  display: "flex",
                  gap: 10,
                  alignItems: "flex-start",
                  fontSize: 15,
                }}
              >
                <input
                  type="checkbox"
                  checked={newConceptConfirmed}
                  onChange={(e) => {
                    setNewConceptConfirmed(e.target.checked);
                    clearFieldError("newConceptConfirmed");
                  }}
                  style={{ marginTop: 4 }}
                />
                <span>
                  I confirm this submission is a different business concept from
                  my previous entry. *
                </span>
              </label>
              {fieldErrors.newConceptConfirmed && (
                <div className="field-error-text">
                  {fieldErrors.newConceptConfirmed}
                </div>
              )}
            </div>
          )}

          <div>
            <label
              style={{
                display: "flex",
                gap: 10,
                alignItems: "flex-start",
                fontSize: 15,
              }}
            >
              <input
                type="checkbox"
                checked={ipAgreementConfirmed}
                onChange={(e) => {
                  setIpAgreementConfirmed(e.target.checked);
                  clearFieldError("ipAgreementConfirmed");
                }}
                style={{ marginTop: 4 }}
              />
              <span>
                I understand I keep 100% ownership of my venture, IP, and
                equity, and grant promotional rights for my team or business
                name, logo, summary, founders&apos; names, college, and video
                link. *
              </span>
            </label>
            {fieldErrors.ipAgreementConfirmed && (
              <div className="field-error-text">
                {fieldErrors.ipAgreementConfirmed}
              </div>
            )}
          </div>
        </section>

        <div
          style={{
            display: "flex",
            gap: 12,
            justifyContent: "flex-end",
            flexWrap: "wrap",
          }}
        >
          <Link href={`/${tenantSlug}/dashboard`} className="cta-btn ghost lg">
            Back to Dashboard
          </Link>
          {isAlreadySubmitted ? (
            <button
              type="button"
              disabled={saving || uploading}
              onClick={() => saveApplication(false)}
              className="cta-btn lg"
            >
              {saving ? "Saving..." : "Save Changes"}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={saving || uploading}
                onClick={() => saveApplication(false)}
                className="cta-btn ghost lg"
              >
                {saving ? "Saving..." : "Save Draft"}
              </button>
              <button
                type="button"
                disabled={saving || uploading}
                onClick={() => saveApplication(true)}
                className="cta-btn lg"
              >
                {saving ? "Submitting..." : "Submit Application →"}
              </button>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
