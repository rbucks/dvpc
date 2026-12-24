"use client";

import { useState } from "react";
import { MailCheck, MailWarning } from "lucide-react";
import { authClient } from "@/lib/auth-client";

interface EmailVerificationBannerProps {
  email: string;
  emailVerified: boolean;
  callbackURL: string;
  justVerified?: boolean;
}

export function EmailVerificationBanner({
  email,
  emailVerified,
  callbackURL,
  justVerified = false,
}: EmailVerificationBannerProps) {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (emailVerified) {
    if (!justVerified) return null;
    return (
      <div
        style={{
          background: "var(--sage-soft)",
          border: "2px solid var(--green)",
          padding: "12px 16px",
          color: "var(--green-deep)",
          fontSize: 14,
          display: "flex",
          alignItems: "center",
          gap: 10,
          fontWeight: 600,
        }}
      >
        <MailCheck size={18} />
        <span>Email verified ({email}). Receipts and competition updates will be delivered to your inbox.</span>
      </div>
    );
  }

  async function resend() {
    setSending(true);
    setError(null);
    try {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      const fullCallback = callbackURL.startsWith("http")
        ? callbackURL
        : `${origin}${callbackURL}`;
      const res = await authClient.sendVerificationEmail({
        email,
        callbackURL: fullCallback,
      });
      if (res.error) {
        setError(res.error.message || "Could not resend verification email.");
        return;
      }
      setSent(true);
    } catch {
      setError("Network error while sending verification email.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      style={{
        background: "#fef3c7",
        border: "2px solid #d97706",
        padding: "14px 16px",
        color: "#92400e",
        fontSize: 14,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 14,
        flexWrap: "wrap",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <MailWarning size={18} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>Verify your email address ({email}):</strong> Confirm your
          email so submission receipts and finalist announcements don&apos;t
          bounce.
          {sent && (
            <div style={{ marginTop: 4, fontWeight: 700, color: "#015a45" }}>
              Verification link sent! Check your inbox (or server console in
              local dev).
            </div>
          )}
          {error && (
            <div style={{ marginTop: 4, fontWeight: 700, color: "#991b1b" }}>
              {error}
            </div>
          )}
        </div>
      </div>
      <button
        type="button"
        disabled={sending || sent}
        onClick={resend}
        className="cta-btn ghost sm"
      >
        {sending
          ? "Sending..."
          : sent
          ? "Verification Sent"
          : "Resend Verification Email"}
      </button>
    </div>
  );
}
