"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { PhoneVerificationGate } from "@/components/PhoneVerificationGate";
import type { TenantTheme } from "@/lib/domain/tenant";
import { themeToCssVars } from "@/components/TenantThemeStyle";

interface VerifyPhoneClientProps {
  nextUrl: string;
  tenantId?: string;
  tenantSlug?: string | null;
  tenantName: string;
  logoUrl?: string | null;
  theme?: TenantTheme | null;
  initialPhone?: string | null;
}

export function VerifyPhoneClient({
  nextUrl,
  tenantId,
  tenantSlug,
  tenantName,
  logoUrl,
  theme,
  initialPhone,
}: VerifyPhoneClientProps) {
  const router = useRouter();
  const accountHref = tenantSlug
    ? `/account?tenant=${encodeURIComponent(tenantSlug)}`
    : "/account";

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
            href={accountHref}
            style={{
              color: "var(--periwinkle-soft)",
              fontFamily: "var(--narrow)",
              fontSize: 13,
              fontWeight: 700,
              textTransform: "uppercase",
              textDecoration: "none",
            }}
          >
            Account
          </Link>
        </div>
      </header>

      <main
        style={{
          maxWidth: 560,
          margin: "56px auto",
          padding: "0 20px",
          display: "flex",
          justifyContent: "center",
        }}
      >
        <PhoneVerificationGate
          tenantId={tenantId}
          tenantSlug={tenantSlug ?? undefined}
          initialPhone={initialPhone}
          title="Confirm your phone number"
          onVerified={() => {
            setTimeout(() => {
              router.push(nextUrl);
              router.refresh();
            }, 600);
          }}
        />
      </main>
    </div>
  );
}
