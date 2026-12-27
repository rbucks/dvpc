"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SchoolListEditor } from "@/components/SchoolListEditor";
import type { OtherAccounts, SchoolEntry } from "@/lib/schools";

interface TenantSummary {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  customDomain: string | null;
  primaryColor: string;
  applicationCount: number;
  cycleCount: number;
}

export function PlatformAdminClient({
  initialTenants,
  initialSchools,
  initialOtherAccounts,
}: {
  initialTenants: TenantSummary[];
  initialSchools: SchoolEntry[];
  initialOtherAccounts: OtherAccounts;
}) {
  const router = useRouter();
  const [tenants, setTenants] = useState(initialTenants);
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const [customDomain, setCustomDomain] = useState("");
  const [primaryColor, setPrimaryColor] = useState("#01775b");
  const [secondaryColor, setSecondaryColor] = useState("#1a3a6c");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function createTenant(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await fetch("/api/platform/tenants", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug,
        name,
        shortName,
        customDomain: customDomain || null,
        primaryColor,
        secondaryColor,
      }),
    });
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Could not create tenant.");
      return;
    }
    setTenants([
      {
        id: data.tenant.id,
        slug: data.tenant.slug,
        name: data.tenant.name,
        shortName: data.tenant.shortName,
        customDomain: data.tenant.customDomain,
        primaryColor: data.tenant.theme.primary,
        applicationCount: 0,
        cycleCount: 1,
      },
      ...tenants,
    ]);
    setSlug("");
    setName("");
    setShortName("");
    setCustomDomain("");
    router.refresh();
  }

  return (
    <main style={{ maxWidth: 1120, margin: "40px auto", padding: "0 24px", display: "grid", gap: 28 }}>
      <div>
        <div className="mono-tag">Platform super-admin</div>
        <h1 className="font-display" style={{ fontSize: 48, lineHeight: 0.95, color: "var(--navy)", margin: "6px 0" }}>
          Multi-Tenant Schools
        </h1>
        <p style={{ color: "var(--ink-2)", margin: 0 }}>
          Each school gets an isolated handle (<code>/handle</code>), optional custom
          domain, brand colors, annual cycles, and applicant portal.
        </p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr", gap: 24, alignItems: "start" }}>
        <div className="portal-card">
          <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: "0 0 14px" }}>
            Active Tenants ({tenants.length})
          </h2>
          <div style={{ display: "grid", gap: 12 }}>
            {tenants.map((t) => (
              <div
                key={t.id}
                style={{
                  border: "2px solid var(--rule)",
                  padding: 16,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <div
                    style={{
                      width: 24,
                      height: 24,
                      background: t.primaryColor,
                      border: "2px solid var(--navy)",
                    }}
                  />
                  <div>
                    <div style={{ fontWeight: 800, color: "var(--navy)" }}>{t.name}</div>
                    <div style={{ fontSize: 13, color: "var(--ink-3)" }}>
                      <code>/{t.slug}</code>
                      {t.customDomain ? ` · ${t.customDomain}` : ""} · {t.cycleCount} cycle(s) · {t.applicationCount} app(s)
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <Link href={`/${t.slug}`} className="cta-btn ghost sm">
                    View Site
                  </Link>
                  <Link href={`/${t.slug}/admin`} className="cta-btn sm">
                    Admin
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="portal-card-bone">
          <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: "0 0 14px" }}>
            Create New School Tenant
          </h2>
          {error && (
            <div style={{ background: "#fee2e2", border: "1px solid #dc2626", color: "#991b1b", padding: 10, fontSize: 14, marginBottom: 12 }}>
              {error}
            </div>
          )}
          <form onSubmit={createTenant} style={{ display: "grid", gap: 12 }}>
            <div>
              <label className="portal-label">Handle (URL slug)</label>
              <input
                className="portal-input"
                placeholder="laney-college"
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                required
              />
            </div>
            <div>
              <label className="portal-label">Competition Name</label>
              <input
                className="portal-input"
                placeholder="Laney College Pitch Challenge"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="portal-label">Short Name</label>
              <input
                className="portal-input"
                placeholder="Laney Pitch"
                value={shortName}
                onChange={(e) => setShortName(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="portal-label">Custom Domain (optional)</label>
              <input
                className="portal-input"
                placeholder="pitch.laney.edu"
                value={customDomain}
                onChange={(e) => setCustomDomain(e.target.value)}
              />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div>
                <label className="portal-label">Primary Color</label>
                <input
                  type="color"
                  className="portal-input"
                  style={{ height: 42, padding: 4 }}
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                />
              </div>
              <div>
                <label className="portal-label">Secondary Color</label>
                <input
                  type="color"
                  className="portal-input"
                  style={{ height: 42, padding: 4 }}
                  value={secondaryColor}
                  onChange={(e) => setSecondaryColor(e.target.value)}
                />
              </div>
            </div>
            <button type="submit" disabled={saving} className="cta-btn" style={{ width: "100%" }}>
              {saving ? "Creating..." : "Create Tenant →"}
            </button>
          </form>
        </div>
      </div>

      <SchoolListEditor initialSchools={initialSchools} initialOtherAccounts={initialOtherAccounts} />
    </main>
  );
}
