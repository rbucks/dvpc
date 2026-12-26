"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Phone, ShieldCheck } from "lucide-react";

interface PhoneVerificationGateProps {
  initialPhone?: string | null;
  tenantId?: string;
  tenantSlug?: string;
  onVerified?: (phoneE164: string) => void;
  title?: string;
}

export function PhoneVerificationGate({
  initialPhone,
  tenantId,
  tenantSlug,
  onVerified,
  title = "Verify your mobile phone number",
}: PhoneVerificationGateProps) {
  const [step, setStep] = useState<"phone" | "code" | "done">("phone");
  const [phoneInput, setPhoneInput] = useState(initialPhone || "");
  const [normalizedPhone, setNormalizedPhone] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function sendOtp(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/phone/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phoneNumber: phoneInput,
          tenantId,
          tenantSlug,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not send verification code.");
        if (data.retryAfterSeconds) setCooldown(data.retryAfterSeconds);
        if (data.mayHaveArrived) {
          setNormalizedPhone(data.phoneNumber);
          setDevCode(null);
          setStep("code");
        }
        return;
      }
      setNormalizedPhone(data.phoneNumber);
      setDevCode(data.devCode ?? null);
      setCooldown(data.cooldownSeconds ?? 60);
      setStep("code");
    } catch {
      setError("Network error while sending SMS code.");
    } finally {
      setLoading(false);
    }
  }

  async function verifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/phone/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phoneNumber: normalizedPhone || phoneInput,
          code: codeInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Verification failed.");
        return;
      }
      setStep("done");
      if (onVerified) {
        onVerified(data.phoneNumber);
      }
    } catch {
      setError("Network error while verifying code.");
    } finally {
      setLoading(false);
    }
  }

  if (step === "done") {
    return (
      <div
        className="portal-card"
        style={{
          borderColor: "var(--green)",
          background: "var(--sage-soft)",
          display: "flex",
          alignItems: "center",
          gap: 14,
        }}
      >
        <CheckCircle2 size={28} color="var(--green-deep)" />
        <div>
          <div
            className="font-narrow"
            style={{
              fontWeight: 700,
              fontSize: 16,
              textTransform: "uppercase",
              color: "var(--green-deep)",
            }}
          >
            Phone verified
          </div>
          <div style={{ fontSize: 14, color: "var(--ink-2)" }}>
            Confirmed mobile number: <strong>{normalizedPhone}</strong>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="portal-card" style={{ maxWidth: 520 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          marginBottom: 10,
        }}
      >
        <ShieldCheck size={22} color="var(--green)" />
        <span className="mono-tag">Required before applying</span>
      </div>
      <h2
        className="font-display"
        style={{ fontSize: 32, lineHeight: 1, color: "var(--navy)", margin: "0 0 10px" }}
      >
        {title}
      </h2>
      <p style={{ fontSize: 15, color: "var(--ink-2)", margin: "0 0 20px" }}>
        We confirm every applicant&apos;s mobile number with a 6-digit SMS code so
        organizers can reach you about screening updates, finalist selection, and
        event-day logistics.
      </p>

      {error && (
        <div
          style={{
            background: "#fee2e2",
            border: "1px solid #dc2626",
            color: "#991b1b",
            padding: "10px 12px",
            fontSize: 14,
            marginBottom: 16,
          }}
        >
          {error}
        </div>
      )}

      {step === "phone" ? (
        <form onSubmit={sendOtp} style={{ display: "grid", gap: 14 }}>
          <div>
            <label htmlFor="otp-phone" className="portal-label">
              Mobile phone number
            </label>
            <div style={{ position: "relative" }}>
              <Phone
                size={16}
                style={{
                  position: "absolute",
                  left: 12,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--ink-3)",
                }}
              />
              <input
                id="otp-phone"
                type="tel"
                required
                placeholder="(925) 555-0199"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                className="portal-input"
                style={{ paddingLeft: 36 }}
              />
            </div>
            <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 6 }}>
              US 10-digit numbers or international E.164 format (+countrycode).
            </div>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="cta-btn"
            style={{ width: "100%" }}
          >
            {loading ? "Sending SMS code..." : "Send 6-Digit Code →"}
          </button>
        </form>
      ) : (
        <form onSubmit={verifyOtp} style={{ display: "grid", gap: 14 }}>
          <div style={{ fontSize: 14, color: "var(--ink-2)" }}>
            Code for <strong>{normalizedPhone}</strong>.{" "}
            <button
              type="button"
              onClick={() => {
                setStep("phone");
                setError(null);
              }}
              style={{
                background: "none",
                border: "none",
                color: "var(--green)",
                fontWeight: 700,
                textDecoration: "underline",
                cursor: "pointer",
                padding: 0,
              }}
            >
              Change number
            </button>
          </div>

          {devCode && (
            <div
              style={{
                background: "#fef3c7",
                border: "2px solid #d97706",
                color: "#92400e",
                padding: "10px 12px",
                fontSize: 14,
              }}
            >
              <strong>Local dev mode (Twilio not configured):</strong> Your SMS
              OTP code is{" "}
              <code
                style={{
                  fontWeight: 800,
                  fontSize: 16,
                  letterSpacing: "0.14em",
                }}
              >
                {devCode}
              </code>
            </div>
          )}

          <div>
            <label htmlFor="otp-code" className="portal-label">
              6-digit verification code
            </label>
            <input
              id="otp-code"
              type="text"
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              required
              placeholder="123456"
              value={codeInput}
              onChange={(e) =>
                setCodeInput(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              className="portal-input"
              style={{
                fontSize: 24,
                letterSpacing: "0.35em",
                fontWeight: 700,
                textAlign: "center",
              }}
            />
          </div>

          <button
            type="submit"
            disabled={loading || codeInput.length !== 6}
            className="cta-btn"
            style={{ width: "100%" }}
          >
            {loading ? "Verifying..." : "Confirm Phone Number →"}
          </button>

          <button
            type="button"
            disabled={cooldown > 0 || loading}
            onClick={() => sendOtp()}
            className="cta-btn ghost sm"
            style={{ width: "100%" }}
          >
            {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
          </button>
        </form>
      )}
    </div>
  );
}
