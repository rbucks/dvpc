"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { signUp } from "@/lib/auth-client";

function SignupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextUrl = searchParams.get("next") || "/4cd/apply";
  const tenantParam = searchParams.get("tenant") || "";
  const querySuffix = tenantParam
    ? `next=${encodeURIComponent(nextUrl)}&tenant=${encodeURIComponent(tenantParam)}`
    : `next=${encodeURIComponent(nextUrl)}`;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [defaultCollege, setDefaultCollege] = useState("Diablo Valley College");
  const [enrollmentType, setEnrollmentType] = useState("credit");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await signUp.email({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        defaultCollege,
        enrollmentType,
      } as Parameters<typeof signUp.email>[0]);

      if (res.error) {
        setError(res.error.message || "Could not create account.");
        return;
      }

      router.push(`/verify-phone?${querySuffix}`);
      router.refresh();
    } catch {
      setError("Signup failed. Please try again.");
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
            href="/"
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
            <img src="/assets/dvc-logo-simple.svg" alt="" style={{ width: 28, height: 28 }} />
            <span>The 4CD Pitch Competition</span>
          </Link>
          <Link
            href={`/login?${querySuffix}`}
            className="cta-btn ghost sm"
            style={{ color: "#fff", borderColor: "rgba(255,255,255,0.4)" }}
          >
            Sign in
          </Link>
        </div>
      </header>

      <main style={{ maxWidth: 520, margin: "48px auto", padding: "0 20px" }}>
        <div className="portal-card">
          <div className="mono-tag" style={{ marginBottom: 8 }}>
            Step 1 of 2 · Create account
          </div>
          <h1
            className="font-display"
            style={{ fontSize: 42, lineHeight: 0.95, color: "var(--navy)", margin: "0 0 10px" }}
          >
            Student &amp; Applicant Sign Up
          </h1>
          <p style={{ fontSize: 15, color: "var(--ink-2)", margin: "0 0 22px" }}>
            Your persistent account carries across competition years. Next,
            we&apos;ll confirm your mobile phone number with a quick SMS code
            before you apply.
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

          <form onSubmit={handleSubmit} style={{ display: "grid", gap: 14 }}>
            <div>
              <label htmlFor="name" className="portal-label">
                Full name
              </label>
              <input
                id="name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="portal-input"
                placeholder="Jordan Rivera"
              />
            </div>

            <div>
              <label htmlFor="email" className="portal-label">
                Email address (any email works)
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

            <div>
              <label htmlFor="password" className="portal-label">
                Password (min 8 characters)
              </label>
              <input
                id="password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="portal-input"
                placeholder="At least 8 characters"
              />
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <label htmlFor="college" className="portal-label">
                  Primary college
                </label>
                <select
                  id="college"
                  value={defaultCollege}
                  onChange={(e) => setDefaultCollege(e.target.value)}
                  className="portal-select"
                >
                  <option>Diablo Valley College</option>
                  <option>Diablo Valley College — San Ramon</option>
                  <option>Contra Costa College</option>
                  <option>Los Medanos College</option>
                  <option>Los Medanos College — Brentwood</option>
                  <option>Community Education (Non-Credit)</option>
                </select>
              </div>
              <div>
                <label htmlFor="enrollment" className="portal-label">
                  Enrollment type
                </label>
                <select
                  id="enrollment"
                  value={enrollmentType}
                  onChange={(e) => setEnrollmentType(e.target.value)}
                  className="portal-select"
                >
                  <option value="credit">Credit student</option>
                  <option value="dual_enrollment">Dual-enrolled HS</option>
                  <option value="non_credit">Non-credit Comm Ed</option>
                </select>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="cta-btn lg"
              style={{ width: "100%", marginTop: 6 }}
            >
              {loading ? "Creating account..." : "Continue to Phone Verification →"}
            </button>
          </form>

          <p
            style={{
              marginTop: 20,
              fontSize: 14,
              color: "var(--ink-2)",
              textAlign: "center",
            }}
          >
            Already have an account?{" "}
            <Link
              href={`/login?${querySuffix}`}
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

export default function SignupPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40 }}>Loading...</div>}>
      <SignupForm />
    </Suspense>
  );
}
