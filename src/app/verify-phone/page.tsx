"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { PhoneVerificationGate } from "@/components/PhoneVerificationGate";

function VerifyPhoneInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextUrl = searchParams.get("next") || "/4cd/apply";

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
            href="/account"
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

export default function VerifyPhonePage() {
  return (
    <Suspense fallback={<div style={{ padding: 40 }}>Loading...</div>}>
      <VerifyPhoneInner />
    </Suspense>
  );
}
