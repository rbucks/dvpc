"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Plus, Trash2, Upload } from "lucide-react";
import { PhoneVerificationGate } from "@/components/PhoneVerificationGate";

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
  user: { name: string; email: string; defaultCollege?: string | null; enrollmentType?: string | null };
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
  const [businessName, setBusinessName] = useState(initialApp?.businessName ?? "");
  const [summary, setSummary] = useState(initialApp?.summary ?? "");
  const [ideaDescription, setIdeaDescription] = useState(
    initialApp?.ideaDescription ?? ""
  );
  const [rationale, setRationale] = useState(initialApp?.rationale ?? "");
  const [college, setCollege] = useState(
    initialApp?.college || user.defaultCollege || colleges[0] || ""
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
            college: user.defaultCollege || colleges[0] || "",
            isLead: true,
          },
        ]
  );

  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function saveApplication(submit: boolean): Promise<string | null> {
    setError(null);
    setStatusMsg(null);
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
        setError(data.error || "Could not save application.");
        return null;
      }

      const id = data.application.id;
      setAppId(id);

      if (submit) {
        router.push(`/${tenantSlug}/dashboard`);
        router.refresh();
      } else {
        setStatusMsg("Draft saved.");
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

    if (!businessName.trim()) {
      setError("Enter a business name first so we can save your draft and attach the PDF.");
      return;
    }

    let currentId = appId;
    if (!currentId) {
      currentId = await saveApplication(false);
      if (!currentId) return;
    }

    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("kind", "initial");
      fd.append("file", file);
      const res = await fetch(
        `/api/tenants/${tenantSlug}/applications/${currentId}/deck`,
        { method: "POST", body: fd }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Deck upload rejected.");
        return;
      }
      setDeckUrl(data.url);
      setDeckFilename(data.filename);
      setDeckSlides(data.slideCount);
      setStatusMsg(
        `Deck uploaded: ${data.filename} (${data.slideCount} / ${cycle.maxSlides} slides ✓)`
      );
    } catch {
      setError("Network error during PDF upload.");
    } finally {
      setUploading(false);
    }
  }

  if (!phoneVerified) {
    return (
      <main style={{ maxWidth: 680, margin: "48px auto", padding: "0 20px", display: "grid", justifyItems: "center", gap: 20 }}>
        <div style={{ textAlign: "center" }}>
          <div className="mono-tag">{tenantName} · {cycle.year}</div>
          <h1 className="font-display" style={{ fontSize: 44, lineHeight: 0.95, color: "var(--navy)", margin: "6px 0" }}>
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
    <main style={{ maxWidth: 880, margin: "36px auto 80px", padding: "0 24px" }}>
      <div style={{ marginBottom: 24 }}>
        <div className="mono-tag">
          {tenantName} · {cycle.year} Application
        </div>
        <h1 className="font-display" style={{ fontSize: 48, lineHeight: 0.95, color: "var(--navy)", margin: "6px 0" }}>
          {appId ? "Edit Application" : "Submit Your Idea"}
        </h1>
        <p style={{ margin: 0, color: "var(--ink-2)" }}>
          Deadline: <strong>{cycle.deadlineLabel}</strong>. Need a starting point?{" "}
          <a href={deckTemplateUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--green)", fontWeight: 700 }}>
            Open the 10-slide pitch deck template →
          </a>
        </p>
      </div>

      {error && (
        <div style={{ background: "#fee2e2", border: "2px solid #dc2626", color: "#991b1b", padding: "12px 16px", marginBottom: 20, fontSize: 15 }}>
          {error}
        </div>
      )}
      {statusMsg && (
        <div style={{ background: "var(--sage-soft)", border: "2px solid var(--green)", color: "var(--green-deep)", padding: "12px 16px", marginBottom: 20, fontSize: 15, fontWeight: 600 }}>
          {statusMsg}
        </div>
      )}

      <div style={{ display: "grid", gap: 24 }}>
        {/* 1. Idea */}
        <section className="portal-card" style={{ display: "grid", gap: 16 }}>
          <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}>
            1. The Business Idea
          </h2>
          <div>
            <label htmlFor="biz-name" className="portal-label">Business / Project Name *</label>
            <input
              id="biz-name"
              className="portal-input"
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="e.g., Delta Grounds Coffee Cart"
            />
          </div>
          <div>
            <label htmlFor="biz-summary" className="portal-label">One-sentence summary *</label>
            <input
              id="biz-summary"
              className="portal-input"
              maxLength={400}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="What do you sell, who is it for, and why does it matter?"
            />
          </div>
          <div>
            <label htmlFor="biz-desc" className="portal-label">Full description of business idea *</label>
            <textarea
              id="biz-desc"
              className="portal-textarea"
              rows={5}
              value={ideaDescription}
              onChange={(e) => setIdeaDescription(e.target.value)}
              placeholder="Explain the problem, your product/service, customers, and feasibility."
            />
          </div>
          <div>
            <label htmlFor="biz-rationale" className="portal-label">Rationale &amp; supporting information</label>
            <textarea
              id="biz-rationale"
              className="portal-textarea"
              rows={4}
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              placeholder="Share customer interviews, surveys, waitlist numbers, quotes, or research."
            />
          </div>
        </section>

        {/* 2. Pitch Deck */}
        <section className="portal-card" style={{ display: "grid", gap: 16 }}>
          <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}>
            2. Pitch Deck (Max {cycle.maxSlides} Slides)
          </h2>
          <div style={{ border: "2px dashed var(--navy)", background: "var(--bone)", padding: 20 }}>
            <label
              htmlFor="deck-pdf"
              style={{ display: "flex", alignItems: "center", gap: 12, cursor: "pointer", fontWeight: 700, color: "var(--navy)" }}
            >
              <Upload size={22} color="var(--green)" />
              <span>{uploading ? "Checking slide count & uploading..." : "Upload PDF Pitch Deck"}</span>
            </label>
            <input
              id="deck-pdf"
              type="file"
              accept="application/pdf"
              style={{ marginTop: 10 }}
              disabled={uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleDeckUpload(file);
              }}
            />
            <div style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 8 }}>
              We automatically verify that your PDF has no more than {cycle.maxSlides} slides (max 20 MB).
            </div>
            {deckUrl && (
              <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 8, color: "var(--green-deep)", fontWeight: 700 }}>
                <CheckCircle2 size={18} />
                <a href={deckUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--green-deep)" }}>
                  {deckFilename || "Uploaded deck"}
                </a>
                {deckSlides !== null && (
                  <span className="portal-badge green">
                    {deckSlides} / {cycle.maxSlides} slides
                  </span>
                )}
              </div>
            )}
          </div>
          <div>
            <label htmlFor="ext-deck" className="portal-label">
              Optional external link (Google Slides / Canva / PowerPoint)
            </label>
            <input
              id="ext-deck"
              type="url"
              className="portal-input"
              placeholder="https://docs.google.com/presentation/..."
              value={externalDeckUrl}
              onChange={(e) => setExternalDeckUrl(e.target.value)}
            />
          </div>
        </section>

        {/* 3. Team */}
        <section className="portal-card" style={{ display: "grid", gap: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}>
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
            Solo founders welcome. List every teammate — only listed members may present on stage.
          </p>
          {members.map((m, i) => (
            <div
              key={i}
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr 1fr auto",
                gap: 10,
                alignItems: "end",
              }}
            >
              <div>
                <label className="portal-label">{m.isLead ? "Lead Name" : "Name"}</label>
                <input
                  className="portal-input"
                  value={m.fullName}
                  onChange={(e) => {
                    const next = [...members];
                    next[i] = { ...m, fullName: e.target.value };
                    setMembers(next);
                  }}
                />
              </div>
              <div>
                <label className="portal-label">Email</label>
                <input
                  className="portal-input"
                  type="email"
                  value={m.email}
                  onChange={(e) => {
                    const next = [...members];
                    next[i] = { ...m, email: e.target.value };
                    setMembers(next);
                  }}
                />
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
                  {colleges.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              {!m.isLead ? (
                <button
                  type="button"
                  aria-label="Remove member"
                  onClick={() => setMembers(members.filter((_, idx) => idx !== i))}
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
          ))}
        </section>

        {/* 4. Eligibility & Rules */}
        <section className="portal-card" style={{ display: "grid", gap: 14 }}>
          <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: 0 }}>
            4. Eligibility &amp; Attestations
          </h2>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label className="portal-label">Lead applicant college</label>
              <select
                className="portal-select"
                value={college}
                onChange={(e) => setCollege(e.target.value)}
              >
                {colleges.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="portal-label">Enrollment type</label>
              <select
                className="portal-select"
                value={enrollmentType}
                onChange={(e) =>
                  setEnrollmentType(
                    e.target.value as "credit" | "dual_enrollment" | "non_credit"
                  )
                }
              >
                <option value="credit">Credit student</option>
                <option value="dual_enrollment">Dual-enrolled high school</option>
                <option value="non_credit">Non-credit Community Education</option>
              </select>
            </div>
          </div>

          <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 15 }}>
            <input
              type="checkbox"
              checked={courseEnrolledConfirmed}
              onChange={(e) => setCourseEnrolledConfirmed(e.target.checked)}
              style={{ marginTop: 4 }}
            />
            <span>
              I confirm I am currently enrolled in at least one eligible course
              (credit or non-credit Community Education). *
            </span>
          </label>

          <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 15 }}>
            <input
              type="checkbox"
              checked={isExistingBusiness}
              onChange={(e) => setIsExistingBusiness(e.target.checked)}
              style={{ marginTop: 4 }}
            />
            <span>This is an existing operating business.</span>
          </label>

          {isExistingBusiness && (
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 15, marginLeft: 24 }}>
              <input
                type="checkbox"
                checked={underRevenueCapConfirmed}
                onChange={(e) => setUnderRevenueCapConfirmed(e.target.checked)}
                style={{ marginTop: 4 }}
              />
              <span>
                I confirm total assets or annual revenue are under $
                {cycle.existingBusinessCapUsd.toLocaleString()}. *
              </span>
            </label>
          )}

          <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 15 }}>
            <input
              type="checkbox"
              checked={isRepeatEntrant}
              onChange={(e) => setIsRepeatEntrant(e.target.checked)}
              style={{ marginTop: 4 }}
            />
            <span>I entered this pitch competition in a previous year.</span>
          </label>

          {isRepeatEntrant && (
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 15, marginLeft: 24 }}>
              <input
                type="checkbox"
                checked={newConceptConfirmed}
                onChange={(e) => setNewConceptConfirmed(e.target.checked)}
                style={{ marginTop: 4 }}
              />
              <span>
                I confirm this submission is a different business concept from my
                previous entry. *
              </span>
            </label>
          )}

          <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: 15 }}>
            <input
              type="checkbox"
              checked={ipAgreementConfirmed}
              onChange={(e) => setIpAgreementConfirmed(e.target.checked)}
              style={{ marginTop: 4 }}
            />
            <span>
              I understand I keep 100% ownership of my venture, IP, and equity,
              and grant promotional rights for my team name and summary. *
            </span>
          </label>
        </section>

        <div style={{ display: "flex", gap: 12, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <Link href={`/${tenantSlug}/dashboard`} className="cta-btn ghost lg">
            Back to Dashboard
          </Link>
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
        </div>
      </div>
    </main>
  );
}
