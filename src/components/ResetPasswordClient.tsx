"use client";

import { useState } from "react";
import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import type { TenantTheme } from "@/lib/domain/tenant";
import { themeToCssVars } from "@/components/TenantThemeStyle";

interface ResetPasswordClientProps {
  token: string;
  urlError: string;
  tenantSlug?: string | null;
  tenantName: string;
  logoUrl?: string | null;
  theme?: TenantTheme | null;
}

export function ResetPasswordClient({
  token,
  urlError,
  tenantSlug,
  tenantName,
  logoUrl,
  theme,
}: ResetPasswordClientProps) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(
    urlError
      ? "This password reset link is invalid or has expired. Please request a new one."
      : null
  );
  const [done, setDone] = useState(false);

  const forgotHref = tenantSlug
    ? `/forgot-password?tenant=${encodeURIComponent(tenantSlug)}`
    : "/forgot-password";
  const loginHref = tenantSlug
    ? `/login?tenant=${encodeURIComponent(tenantSlug)}&next=${encodeURIComponent(`/${tenantSlug}/dashboard`)}`
    : "/login";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!token) {
      setError("Missing reset token. Please request a new password reset link.");
      return;
    }
    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const res = await authClient.resetPassword({
        newPassword,
        token,
      });
      if (res.error) {
        setError(
          res.error.message ||
            "Could not reset password. The link may have expired."
        );
        return;
      }
      setDone(true);
    } catch {
      setError("Network error while resetting password. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "var(--paper)",
        ...(theme ? themeToCssVars(theme) : {}),
      }}
    >
      <header
        style={{
          background: "var(--navy-deep)",
          color: "#fff",
          padding: "14px 24px",
          borderBottom: "4px solid var(--green)",
        }}
      >
        <div
          style={{
            maxWidth: 1120,
            margin: "0 auto",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <Link
            href={tenantSlug ? `/${tenantSlug}` : "/"}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              color: "#fff",
              textDecoration: "none",
              fontFamily: "var(--narrow)",
              fontWeight: 700,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              fontSize: 14,
            }}
          >
            {logoUrl && (
              <img src={logoUrl} alt="" style={{ width: 28, height: 28 }} />
            )}
            <span>{tenantName}</span>
          </Link>
          <Link
            href={loginHref}
            className="cta-btn ghost sm"
            style={{ color: "#fff", borderColor: "rgba(255,255,255,0.4)" }}
          >
            Sign in
          </Link>
        </div>
      </header>

      <main style={{ maxWidth: 480, margin: "56px auto", padding: "0 20px" }}>
        <div className="portal-card">
          <div className="mono-tag" style={{ marginBottom: 8 }}>
            Account recovery
          </div>
          <h1
            className="font-display"
            style={{
              fontSize: 42,
              lineHeight: 0.95,
              color: "var(--navy)",
              margin: "0 0 12px",
            }}
          >
            Choose New Password
          </h1>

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

          {done ? (
            <div
              style={{
                background: "var(--sage-soft)",
                border: "2px solid var(--green)",
                padding: 16,
                fontSize: 15,
                color: "var(--green-deep)",
                display: "grid",
                gap: 12,
              }}
            >
              <div>
                <strong>Password updated!</strong> You can now sign in with your
                new password.
              </div>
              <Link
                href={loginHref}
                className="cta-btn sm"
                style={{ justifySelf: "start" }}
              >
                Continue to Sign In →
              </Link>
            </div>
          ) : !token || urlError ? (
            <div style={{ display: "grid", gap: 14 }}>
              <p style={{ margin: 0, fontSize: 15, color: "var(--ink-2)" }}>
                Request a fresh reset link to continue.
              </p>
              <Link
                href={forgotHref}
                className="cta-btn lg"
                style={{ width: "100%" }}
              >
                Request New Reset Link →
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: "grid", gap: 14 }}>
              <div>
                <label htmlFor="new-pw" className="portal-label">
                  New password (min 8 characters)
                </label>
                <input
                  id="new-pw"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="portal-input"
                  placeholder="At least 8 characters"
                />
              </div>
              <div>
                <label htmlFor="confirm-pw" className="portal-label">
                  Confirm new password
                </label>
                <input
                  id="confirm-pw"
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="portal-input"
                  placeholder="Repeat password"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="cta-btn lg"
                style={{ width: "100%" }}
              >
                {loading ? "Updating password..." : "Set New Password →"}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
