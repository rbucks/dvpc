"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signUp } from "@/lib/auth-client";
import { MAX_NAME_LENGTH } from "@/lib/domain/names";
import { PHONE_CODES_ON } from "@/lib/phone-codes";
import type { TenantTheme } from "@/lib/domain/tenant";
import { PhoneField } from "@/components/PhoneField";
import { themeToCssVars } from "@/components/TenantThemeStyle";

interface SignupClientProps {
  nextUrl: string;
  tenantSlug?: string | null;
  tenantName: string;
  logoUrl?: string | null;
  theme?: TenantTheme | null;
  colleges: string[];
}

export function SignupClient({
  nextUrl,
  tenantSlug,
  tenantName,
  logoUrl,
  theme,
  colleges,
}: SignupClientProps) {
  const router = useRouter();
  const querySuffix = tenantSlug
    ? `next=${encodeURIComponent(nextUrl)}&tenant=${encodeURIComponent(tenantSlug)}`
    : `next=${encodeURIComponent(nextUrl)}`;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [defaultCollege, setDefaultCollege] = useState(colleges[0] ?? "");
  const [enrollmentType, setEnrollmentType] = useState("credit");
  const [phone, setPhone] = useState("");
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
        defaultCollege: defaultCollege.trim() || undefined,
        enrollmentType,
        phone,
      } as Parameters<typeof signUp.email>[0]);

      if (res.error) {
        setError(res.error.message || "Could not create account.");
        return;
      }

      router.push(PHONE_CODES_ON ? `/verify-phone?${querySuffix}` : nextUrl);
      router.refresh();
    } catch {
      setError("Signup failed. Please try again.");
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
            Create account
          </div>
          <h1
            className="font-display"
            style={{
              fontSize: 42,
              lineHeight: 0.95,
              color: "var(--navy)",
              margin: "0 0 10px",
            }}
          >
            Applicant Sign Up
          </h1>
          <p style={{ fontSize: 15, color: "var(--ink-2)", margin: "0 0 22px" }}>
            Your persistent account carries across competition years.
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
                maxLength={MAX_NAME_LENGTH}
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

            <div className="portal-two-col">
              <div>
                <label htmlFor="college" className="portal-label">
                  {colleges.length > 0 ? "Primary college / campus" : "School / campus"}
                </label>
                {colleges.length > 0 ? (
                  <select
                    id="college"
                    value={defaultCollege}
                    onChange={(e) => setDefaultCollege(e.target.value)}
                    className="portal-select"
                  >
                    {colleges.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id="college"
                    type="text"
                    value={defaultCollege}
                    onChange={(e) => setDefaultCollege(e.target.value)}
                    className="portal-input"
                    placeholder="Your college or campus"
                  />
                )}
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

            <PhoneField value={phone} onChange={setPhone} />

            <button
              type="submit"
              disabled={loading}
              className="cta-btn lg"
              style={{ width: "100%", marginTop: 6 }}
            >
              {loading ? "Creating account..." : "Create Account →"}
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
