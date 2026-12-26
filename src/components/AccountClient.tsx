"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatPhoneDisplay } from "@/lib/domain/phone";
import { PHONE_CODES_ON } from "@/lib/phone-codes";
import { PhoneField } from "@/components/PhoneField";
import { PhoneVerificationGate } from "@/components/PhoneVerificationGate";
import { EmailVerificationBanner } from "@/components/EmailVerificationBanner";

interface AccountClientProps {
  tenantId?: string | null;
  tenantSlug?: string | null;
  tenantName?: string | null;
  schools: string[];
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    phoneNumber: string | null;
    phoneNumberVerified: boolean;
    city: string | null;
    defaultCollege: string | null;
    enrollmentType: string | null;
    isSuperAdmin: boolean;
  };
  emailJustVerified?: boolean;
  applications: {
    id: string;
    businessName: string;
    status: string;
    tenantSlug: string;
    tenantName: string;
    cycleYear: number;
  }[];
  roles: {
    id: string;
    role: string;
    tenantSlug: string;
    tenantName: string;
    cycleYear: number;
  }[];
}

export function AccountClient({
  tenantId,
  tenantSlug,
  tenantName,
  schools,
  user: initialUser,
  emailJustVerified = false,
  applications,
  roles,
}: AccountClientProps) {
  const router = useRouter();
  const [name, setName] = useState(initialUser.name);
  const [city, setCity] = useState(initialUser.city || "");
  const [savedSchool, setSavedSchool] = useState(initialUser.defaultCollege || "");
  const [school, setSchool] = useState(savedSchool);
  const [enrollmentType, setEnrollmentType] = useState(
    initialUser.enrollmentType || "credit"
  );
  const [phoneVerified, setPhoneVerified] = useState(
    initialUser.phoneNumberVerified
  );
  const [phoneNumber, setPhoneNumber] = useState(initialUser.phoneNumber);
  const [showOtpGate, setShowOtpGate] = useState(
    !initialUser.phoneNumberVerified
  );
  const savedPhone = formatPhoneDisplay(phoneNumber);
  const [phone, setPhone] = useState(savedPhone);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    const res = await fetch("/api/account/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        city,
        enrollmentType,
        // Only a school or number that was edited here, so an open page cannot bring back
        // an old one.
        ...(school !== savedSchool && { defaultCollege: school }),
        ...(phone.trim() !== savedPhone && { phoneNumber: phone }),
      }),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setSaving(false);
    if (res?.ok) {
      setSavedSchool(data.user.defaultCollege || "");
      setSchool(data.user.defaultCollege || "");
      setPhoneNumber(data.user.phoneNumber);
      setPhone(formatPhoneDisplay(data.user.phoneNumber));
      setMessage({ text: "Profile saved.", failed: false });
      router.refresh();
    } else {
      setMessage({ text: data?.error || "Could not save profile.", failed: true });
      // The list of schools may have changed since this page was opened.
      router.refresh();
    }
  }

  return (
    <main style={{ maxWidth: 960, margin: "40px auto", padding: "0 24px", display: "grid", gap: 28 }}>
      <div>
        <div className="mono-tag">Persistent account</div>
        <h1 className="font-display" style={{ fontSize: 48, lineHeight: 0.95, color: "var(--navy)", margin: "6px 0" }}>
          {initialUser.name}
        </h1>
        <p style={{ color: "var(--ink-2)", margin: 0 }}>
          {initialUser.email}
          {initialUser.isSuperAdmin && (
            <>
              {" "}
              · <Link href="/platform" style={{ color: "var(--green)", fontWeight: 700 }}>Platform Super-Admin →</Link>
            </>
          )}
        </p>
      </div>

      <EmailVerificationBanner
        email={initialUser.email}
        emailVerified={initialUser.emailVerified}
        callbackURL={
          tenantSlug
            ? `/account?emailVerified=1&tenant=${encodeURIComponent(tenantSlug)}`
            : "/account?emailVerified=1"
        }
        justVerified={emailJustVerified}
      />

      <div className={PHONE_CODES_ON ? "portal-two-col" : undefined} style={{ gap: 24, alignItems: "start" }}>
        <div className="portal-card">
          <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: "0 0 16px" }}>
            Profile Details
          </h2>
          <form onSubmit={saveProfile} style={{ display: "grid", gap: 14 }}>
            <div>
              <label className="portal-label">Full name</label>
              <input
                className="portal-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="portal-label">City</label>
              <input
                className="portal-input"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Pleasant Hill"
              />
            </div>
            <div>
              <label htmlFor="school" className="portal-label">
                School / campus
              </label>
              <select
                id="school"
                className="portal-select"
                value={school}
                onChange={(e) => setSchool(e.target.value)}
              >
                {!schools.includes(school) && (
                  <option value={school}>{school || "Choose your school"}</option>
                )}
                {savedSchool && savedSchool !== school && !schools.includes(savedSchool) && (
                  <option value={savedSchool}>{savedSchool}</option>
                )}
                {schools.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="portal-label">Enrollment type</label>
              <select
                className="portal-select"
                value={enrollmentType}
                onChange={(e) => setEnrollmentType(e.target.value)}
              >
                <option value="credit">Credit student</option>
                <option value="dual_enrollment">Dual-enrolled HS</option>
                <option value="non_credit">Non-credit Comm Ed</option>
              </select>
            </div>
            {!PHONE_CODES_ON && <PhoneField value={phone} onChange={setPhone} />}
            {message && (
              <div
                role="status"
                style={{ fontSize: 14, color: message.failed ? "#991b1b" : "var(--green-deep)", fontWeight: 600 }}
              >
                {message.text}
              </div>
            )}
            <button type="submit" disabled={saving} className="cta-btn">
              {saving ? "Saving..." : "Save Profile"}
            </button>
          </form>
        </div>

        {PHONE_CODES_ON && (
          <div style={{ display: "grid", gap: 20 }}>
            {phoneVerified && !showOtpGate ? (
              <div className="portal-card" style={{ borderColor: "var(--green)", background: "var(--sage-soft)" }}>
                <div className="portal-badge green" style={{ marginBottom: 10 }}>
                  Verified via SMS OTP
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: "var(--navy)" }}>
                  {formatPhoneDisplay(phoneNumber)}
                </div>
                <p style={{ fontSize: 14, color: "var(--ink-2)", margin: "8px 0 14px" }}>
                  Your mobile number is confirmed for pitch competition applications.
                </p>
                <button
                  type="button"
                  className="cta-btn ghost sm"
                  onClick={() => setShowOtpGate(true)}
                >
                  Update / re-verify number
                </button>
              </div>
            ) : (
              <PhoneVerificationGate
                tenantId={tenantId ?? undefined}
                tenantSlug={tenantSlug ?? undefined}
                initialPhone={phoneNumber}
                onVerified={(p) => {
                  setPhoneNumber(p);
                  setPhoneVerified(true);
                  setShowOtpGate(false);
                  router.refresh();
                }}
              />
            )}
          </div>
        )}
      </div>

      <div className="portal-two-col" style={{ gap: 24 }}>
        <div className="portal-card-bone">
          <h3 className="font-display" style={{ fontSize: 26, color: "var(--navy)", margin: "0 0 12px" }}>
            Your Applications
          </h3>
          {applications.length === 0 ? (
            <p style={{ fontSize: 14, color: "var(--ink-3)" }}>
              No applications submitted yet.{" "}
              <Link
                href={tenantSlug ? `/${tenantSlug}/apply` : "/apply"}
                style={{ color: "var(--green)", fontWeight: 700 }}
              >
                {tenantName ? `Apply to ${tenantName} →` : "Start an application →"}
              </Link>
            </p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {applications.map((a) => (
                <Link
                  key={a.id}
                  href={`/${a.tenantSlug}/dashboard`}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: 12,
                    background: "#fff",
                    border: "1px solid var(--rule)",
                    textDecoration: "none",
                    color: "var(--navy)",
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700 }}>{a.businessName}</div>
                    <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
                      {a.tenantName} · {a.cycleYear}
                    </div>
                  </div>
                  <span className="portal-badge">{a.status}</span>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="portal-card-bone">
          <h3 className="font-display" style={{ fontSize: 26, color: "var(--navy)", margin: "0 0 12px" }}>
            Your Competition Roles
          </h3>
          {roles.length === 0 ? (
            <p style={{ fontSize: 14, color: "var(--ink-3)" }}>
              Applicant account. Screeners, judges, and organizers see their portals here.
            </p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {roles.map((r) => {
                const href =
                  r.role === "admin"
                    ? `/${r.tenantSlug}/admin`
                    : r.role === "judge"
                    ? `/${r.tenantSlug}/judge`
                    : `/${r.tenantSlug}/screen`;
                return (
                  <Link
                    key={r.id}
                    href={href}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: 12,
                      background: "#fff",
                      border: "1px solid var(--rule)",
                      textDecoration: "none",
                      color: "var(--navy)",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700 }}>{r.tenantName}</div>
                      <div style={{ fontSize: 12, color: "var(--ink-3)" }}>
                        {r.cycleYear} cycle
                      </div>
                    </div>
                    <span className="portal-badge green">{r.role}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
