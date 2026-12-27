"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { authClient } from "@/lib/auth-client";

interface LostAccessNoticeProps {
  /** The signed-in person's own address. */
  email: string;
  password: boolean;
  phone: boolean;
}

/** Tells someone that proving their address removed the password or phone number typed before. */
export function LostAccessNotice({ email, password, phone }: LostAccessNoticeProps) {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  async function sendLink() {
    setState("sending");
    setError(null);
    const res = await authClient
      .requestPasswordReset({ email, redirectTo: "/reset-password" })
      .catch(() => null);
    if (res && !res.error) return setState("sent");
    setState("idle");
    setError(res?.error?.message || "Could not send the link. Please try again.");
  }

  // The link leads to this page, where the password is being set.
  if (usePathname() === "/reset-password") return null;

  const what =
    password && phone ? "password and phone number" : password ? "password" : "phone number";

  return (
    <div
      role="status"
      style={{
        background: "#fef3c7",
        borderBottom: "2px solid #d97706",
        color: "#78350f",
        fontSize: 15,
        lineHeight: 1.45,
      }}
    >
      <div
        style={{
          maxWidth: 1080,
          margin: "0 auto",
          padding: "16px 24px",
          display: "grid",
          gap: 10,
          justifyItems: "start",
          overflowWrap: "anywhere",
        }}
      >
        <strong>Your email address is confirmed and you are signed in.</strong>
        <span>
          For your security, we removed the {what} entered before that, because someone else
          could have signed up with your address.
          {password && " Set a new password so that you can sign in again later."}
          {phone && (
            <>
              {" "}
              You can add your phone number again on{" "}
              <Link href="/account" style={{ color: "inherit", fontWeight: 700 }}>
                your account page
              </Link>
              .
            </>
          )}
        </span>
        {password &&
          (state === "sent" ? (
            <span>
              <strong>We are sending a link to {email}.</strong> Open it to choose your new
              password. If nothing arrives in a few minutes, check your spam folder, then{" "}
              <button
                type="button"
                onClick={() => setState("idle")}
                style={{
                  background: "none", border: 0, padding: 0, font: "inherit", fontWeight: 700,
                  color: "inherit", textDecoration: "underline", cursor: "pointer",
                }}
              >
                try again
              </button>
              .
            </span>
          ) : (
            <button
              type="button"
              className="cta-btn sm"
              style={{ whiteSpace: "normal" }}
              disabled={state === "sending"}
              onClick={sendLink}
            >
              {state === "sending" ? "Sending..." : "Email me a link to set a password"}
            </button>
          ))}
        {error && (
          <span role="alert" style={{ color: "#991b1b", fontWeight: 700 }}>
            {error}
          </span>
        )}
      </div>
    </div>
  );
}
