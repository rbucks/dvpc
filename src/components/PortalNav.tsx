"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "@/lib/auth-client";

interface PortalNavProps {
  tenantSlug?: string | null;
  tenantName: string;
  logoUrl?: string | null;
  cycleYear?: number | null;
  cyclePhase?: string | null;
  user: {
    name: string;
    email: string;
    phoneNumberVerified?: boolean;
    isSuperAdmin?: boolean;
  } | null;
  roles?: {
    isAdmin: boolean;
    isScreener: boolean;
    isJudge: boolean;
    isSuperAdmin: boolean;
  };
}

export function PortalNav({
  tenantSlug,
  tenantName,
  logoUrl,
  cycleYear,
  cyclePhase,
  user,
  roles,
}: PortalNavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const base = tenantSlug ? `/${tenantSlug}` : "/";
  const accountHref = tenantSlug
    ? `/account?tenant=${encodeURIComponent(tenantSlug)}`
    : "/account";

  const links = tenantSlug
    ? [
        { href: base, label: "Site", show: true },
        { href: `${base}/dashboard`, label: "Dashboard", show: Boolean(user) },
        { href: `${base}/apply`, label: "Apply", show: true },
        {
          href: `${base}/screen`,
          label: "Screen",
          show: Boolean(roles?.isScreener || roles?.isAdmin),
        },
        {
          href: `${base}/judge`,
          label: "Judge",
          show: Boolean(roles?.isJudge || roles?.isAdmin),
        },
        { href: `${base}/vote`, label: "Vote", show: true },
        {
          href: `${base}/admin`,
          label: "Admin",
          show: Boolean(roles?.isAdmin),
        },
        {
          href: "/platform",
          label: "Platform",
          show: Boolean(roles?.isSuperAdmin || user?.isSuperAdmin),
        },
      ].filter((l) => l.show)
    : [
        { href: "/", label: "Home", show: true },
        {
          href: "/platform",
          label: "Platform",
          show: Boolean(roles?.isSuperAdmin || user?.isSuperAdmin),
        },
      ].filter((l) => l.show);

  return (
    <header
      style={{
        background: "var(--navy-deep)",
        color: "var(--periwinkle-soft)",
        borderBottom: "4px solid var(--green)",
      }}
    >
      <div
        style={{
          maxWidth: 1280,
          margin: "0 auto",
          padding: "12px 24px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <Link
            href={base}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              color: "#fff",
              textDecoration: "none",
              fontFamily: "var(--narrow)",
              fontWeight: 700,
              fontSize: 15,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
            }}
          >
            {logoUrl && (
              <img src={logoUrl} alt="" style={{ width: 28, height: 28 }} />
            )}
            <span>{tenantName}</span>
          </Link>
          {cycleYear && (
            <span
              style={{
                fontFamily: "var(--narrow)",
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: "0.14em",
                textTransform: "uppercase",
                padding: "3px 8px",
                background: "rgba(181,219,175,0.18)",
                color: "var(--sage)",
                border: "1px solid rgba(181,219,175,0.4)",
              }}
            >
              {cycleYear} · {cyclePhase ?? "active"}
            </span>
          )}
        </div>

        <nav
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            flexWrap: "wrap",
            fontFamily: "var(--narrow)",
            fontWeight: 700,
            fontSize: 13,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
          }}
        >
          {links.map((l) => {
            const active =
              l.href === base ? pathname === base : pathname.startsWith(l.href);
            return (
              <Link
                key={l.href}
                href={l.href}
                style={{
                  color: active ? "var(--sage)" : "var(--periwinkle-soft)",
                  textDecoration: "none",
                  borderBottom: active
                    ? "2px solid var(--sage)"
                    : "2px solid transparent",
                  paddingBottom: 2,
                }}
              >
                {l.label}
              </Link>
            );
          })}
          {user ? (
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Link
                href={accountHref}
                style={{
                  color: "#fff",
                  textDecoration: "none",
                  fontSize: 12,
                  padding: "4px 10px",
                  border: "1px solid rgba(255,255,255,0.28)",
                }}
              >
                {user.name.split(" ")[0]}
                {user.phoneNumberVerified ? " ✓" : " • Verify"}
              </Link>
              <button
                type="button"
                onClick={async () => {
                  await signOut();
                  router.push(base);
                  router.refresh();
                }}
                style={{
                  background: "transparent",
                  border: "1px solid rgba(154,166,214,0.4)",
                  color: "var(--periwinkle-soft)",
                  padding: "4px 10px",
                  fontFamily: "var(--narrow)",
                  fontWeight: 700,
                  fontSize: 12,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  cursor: "pointer",
                }}
              >
                Sign out
              </button>
            </div>
          ) : (
            <Link
              href={
                tenantSlug
                  ? `/login?next=${encodeURIComponent(pathname)}&tenant=${encodeURIComponent(tenantSlug)}`
                  : `/login?next=${encodeURIComponent(pathname)}`
              }
              className="cta-btn sm"
            >
              Sign in
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
