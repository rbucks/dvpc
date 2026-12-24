"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function AcceptInviteButton({ token }: { token: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setLoading(true);
    setError(null);
    const res = await fetch(`/api/invites/${encodeURIComponent(token)}/accept`, {
      method: "POST",
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setError(data.error || "Could not accept invite.");
      return;
    }
    router.push(data.destination);
    router.refresh();
  }

  return (
    <div>
      {error && (
        <div
          style={{
            background: "#fee2e2",
            border: "1px solid #dc2626",
            color: "#991b1b",
            padding: 10,
            fontSize: 14,
            marginBottom: 14,
          }}
        >
          {error}
        </div>
      )}
      <button onClick={accept} disabled={loading} className="cta-btn lg" style={{ width: "100%" }}>
        {loading ? "Accepting..." : "Accept Invite & Open Portal →"}
      </button>
    </div>
  );
}
