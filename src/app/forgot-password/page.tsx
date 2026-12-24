"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";

function ForgotPasswordForm() {
  const searchParams = useSearchParams();
  const tenantParam = searchParams.get("tenant") || "";
  const nextUrl = searchParams.get("next") || "";

  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const loginQuery = new URLSearchParams();
  if (nextUrl) loginQuery.set("next", nextUrl);
  if (tenantParam) loginQuery.set("tenant", tenantParam);
  const loginHref = loginQuery.toString()
    ? `/login?${loginQuery.toString()}`
    : "/login";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      const redirectPath = tenantParam
        ? `/reset-password?tenant=${encodeURIComponent(tenantParam)}`
        : "/reset-password";
      const res = await authClient.requestPasswordReset({
        email: email.trim().toLowerCase(),
        redirectTo: `${origin}${redirectPath}`,
      });
      if (res.error) {
        setError(res.error.message || "Could not send password reset email.");
        return;
      }
      setSent(true);
    } catch {
      setError("Could not send password reset email. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ minHeight: "100vh", background: "var(--paper)" }}>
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
            href={tenantParam ? `/${tenantParam}` : "/"}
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
            <img
              src="/assets/dvc-logo-simple.svg"
              alt=""
              style={{ width: 28, height: 28 }}
            />
            <span>Pitch Competition Portal</span>
          </Link>
          <Link
            href={loginHref}
            className="cta-btn ghost sm"
            style={{ color: "#fff", borderColor: "rgba(255,255,255,0.4)" }}
          >
            Back to sign in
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
            Reset Password
          </h1>
          <p style={{ fontSize: 15, color: "var(--ink-2)", margin: "0 0 20px" }}>
            Enter your account email and we&apos;ll send you a link to set a new
            password.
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

          {sent ? (
            <div
              style={{
                background: "var(--sage-soft)",
                border: "2px solid var(--green)",
                padding: 16,
                fontSize: 15,
                color: "var(--green-deep)",
              }}
            >
              <strong>Check your inbox.</strong> If an account exists for{" "}
              <strong>{email}</strong>, we sent a password reset link. (In local
              dev without Resend, the link is printed in the server console.)
            </div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: "grid", gap: 14 }}>
              <div>
                <label htmlFor="reset-email" className="portal-label">
                  Email address
                </label>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="portal-input"
                  placeholder="you@example.com"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="cta-btn lg"
                style={{ width: "100%" }}
              >
                {loading ? "Sending link..." : "Send Reset Link →"}
              </button>
            </form>
          )}

          <p
            style={{
              marginTop: 22,
              fontSize: 14,
              color: "var(--ink-2)",
              textAlign: "center",
            }}
          >
            Remembered your password?{" "}
            <Link
              href={loginHref}
              style={{ color: "var(--green)", fontWeight: 700 }}
            >
              Sign in →
            </Link>
          </p>
        </div>
      </main>
    </div>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40 }}>Loading...</div>}>
      <ForgotPasswordForm />
    </Suspense>
  );
}
