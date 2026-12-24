"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { authClient, signIn } from "@/lib/auth-client";
import type { TenantTheme } from "@/lib/domain/tenant";
import { themeToCssVars } from "@/components/TenantThemeStyle";

interface LoginClientProps {
  nextUrl: string;
  tenantSlug?: string | null;
  tenantName: string;
  logoUrl?: string | null;
  theme?: TenantTheme | null;
}

export function LoginClient({
  nextUrl,
  tenantSlug,
  tenantName,
  logoUrl,
  theme,
}: LoginClientProps) {
  const router = useRouter();
  const querySuffix = tenantSlug
    ? `next=${encodeURIComponent(nextUrl)}&tenant=${encodeURIComponent(tenantSlug)}`
    : `next=${encodeURIComponent(nextUrl)}`;

  const [mode, setMode] = useState<"password" | "magic">("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [magicSent, setMagicSent] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === "password") {
        const res = await signIn.email({
          email: email.trim(),
          password,
        });
        if (res.error) {
          setError(res.error.message || "Invalid email or password.");
          return;
        }
        router.push(nextUrl);
        router.refresh();
      } else {
        const res = await authClient.signIn.magicLink({
          email: email.trim(),
          callbackURL: nextUrl,
        });
        if (res.error) {
          setError(res.error.message || "Could not send sign-in link.");
          return;
        }
        setMagicSent(true);
      }
    } catch {
      setError("Sign-in failed. Please try again.");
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
          <Link href={`/signup?${querySuffix}`} className="cta-btn sm">
            Create account
          </Link>
        </div>
      </header>

      <main style={{ maxWidth: 480, margin: "56px auto", padding: "0 20px" }}>
        <div className="portal-card">
          <div className="mono-tag" style={{ marginBottom: 8 }}>
            Portal sign in
          </div>
          <h1
            className="font-display"
            style={{
              fontSize: 44,
              lineHeight: 0.95,
              color: "var(--navy)",
              margin: "0 0 18px",
            }}
          >
            Welcome back
          </h1>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 8,
              marginBottom: 20,
            }}
          >
            <button
              type="button"
              onClick={() => {
                setMode("password");
                setMagicSent(false);
                setError(null);
              }}
              className={mode === "password" ? "cta-btn sm" : "cta-btn ghost sm"}
            >
              Password
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("magic");
                setMagicSent(false);
                setError(null);
              }}
              className={mode === "magic" ? "cta-btn sm" : "cta-btn ghost sm"}
            >
              Email Magic Link
            </button>
          </div>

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

          {magicSent ? (
            <div
              style={{
                background: "var(--sage-soft)",
                border: "2px solid var(--green)",
                padding: 16,
                fontSize: 15,
                color: "var(--green-deep)",
              }}
            >
              <strong>Check your email!</strong> We sent a one-click sign-in link
              to <strong>{email}</strong>. (In local dev without Resend, the link
              is printed in the server console.)
            </div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: "grid", gap: 14 }}>
              <div>
                <label htmlFor="email" className="portal-label">
                  Email address
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="portal-input"
                  placeholder="you@example.com"
                />
              </div>

              {mode === "password" && (
                <div>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "baseline",
                    }}
                  >
                    <label htmlFor="password" className="portal-label">
                      Password
                    </label>
                    <Link
                      href={`/forgot-password?${querySuffix}`}
                      style={{
                        fontSize: 13,
                        color: "var(--green)",
                        fontWeight: 700,
                        textDecoration: "none",
                      }}
                    >
                      Forgot password?
                    </Link>
                  </div>
                  <input
                    id="password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="portal-input"
                    placeholder="••••••••"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="cta-btn lg"
                style={{ width: "100%", marginTop: 4 }}
              >
                {loading
                  ? "Signing in..."
                  : mode === "password"
                  ? "Sign In →"
                  : "Send Magic Link →"}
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
            New applicant?{" "}
            <Link
              href={`/signup?${querySuffix}`}
              style={{ color: "var(--green)", fontWeight: 700 }}
            >
              Create an applicant account →
            </Link>
          </p>
        </div>

        <div
          className="portal-card-bone"
          style={{
            marginTop: 18,
            padding: 16,
            fontSize: 13,
            color: "var(--ink-2)",
          }}
        >
          <strong
            className="font-narrow"
            style={{
              textTransform: "uppercase",
              letterSpacing: "0.08em",
              color: "var(--navy)",
            }}
          >
            Screeners &amp; Judges
          </strong>
          <p style={{ margin: "6px 0 0" }}>
            Use your invite email with <strong>Email Magic Link</strong> (or the
            invite link from your organizer) to jump straight into your scoring
            queue.
          </p>
        </div>
      </main>
    </div>
  );
}
