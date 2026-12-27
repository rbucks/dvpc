"use client";

import { useState } from "react";
import { MAX_SCHOOL_LENGTH } from "@/lib/domain/schools";
import type { OtherAccounts, SchoolEntry } from "@/lib/schools";

/** The choices for "School / campus" at sign-up and on the account page. */
export function SchoolListEditor({
  initialSchools,
  initialOtherAccounts,
}: {
  initialSchools: SchoolEntry[];
  initialOtherAccounts: OtherAccounts;
}) {
  const [schools, setSchools] = useState(initialSchools);
  const [otherAccounts, setOtherAccounts] = useState(initialOtherAccounts);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; from: string; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(method: "POST" | "PATCH", body: object): Promise<boolean> {
    setSaving(true);
    setError(null);
    const res = await fetch("/api/platform/schools", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setSaving(false);
    if (!res?.ok || !data?.schools) {
      setError(data?.error || "Could not save the list. Please try again.");
      return false;
    }
    setSchools(data.schools);
    setOtherAccounts(data.otherAccounts);
    return true;
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (await send("POST", { name: newName })) setNewName("");
  }

  async function rename(e: React.FormEvent) {
    e.preventDefault();
    if (await send("PATCH", { action: "rename", ...renaming })) setRenaming(null);
  }

  return (
    <section className="portal-card">
      <h2 className="font-display" style={{ fontSize: 28, color: "var(--navy)", margin: "0 0 8px" }}>
        School / Campus List
      </h2>
      <p style={{ fontSize: 14, color: "var(--ink-2)", margin: "0 0 14px" }}>
        The choices at sign-up and on the account page, for the whole site. The colleges in a
        competition&apos;s application form are a separate list.
      </p>
      {error && (
        <div
          role="alert"
          style={{ background: "#fee2e2", border: "1px solid #dc2626", color: "#991b1b", padding: 10, fontSize: 14, marginBottom: 12 }}
        >
          {error}
        </div>
      )}
      {!schools.some((s) => s.isActive) && (
        <p style={{ fontSize: 14, color: "#991b1b", margin: "0 0 12px" }}>
          No school is in use, so people sign up without one.
        </p>
      )}
      <ul style={{ display: "grid", gap: 10, listStyle: "none", margin: 0, padding: 0 }}>
        {schools.map((s, i) => (
          <li
            key={s.id}
            style={{
              border: "2px solid var(--rule)",
              padding: 12,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            {renaming?.id === s.id ? (
              <form onSubmit={rename} style={{ display: "grid", gap: 8, flex: 1, minWidth: 240 }}>
                <input
                  className="portal-input"
                  aria-label={`New name for ${s.name}`}
                  value={renaming.name}
                  maxLength={MAX_SCHOOL_LENGTH}
                  onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                  required
                  autoFocus
                />
                <div style={{ fontSize: 13, color: "var(--ink-3)" }}>
                  Accounts with this school get the new name too. For a different school, add a new
                  entry instead.
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="submit" disabled={saving} className="cta-btn sm">
                    Save Name
                  </button>
                  <button type="button" className="cta-btn ghost sm" onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div>
                  <div style={{ fontWeight: 800, color: s.isActive ? "var(--navy)" : "var(--ink-3)" }}>
                    {s.name}
                  </div>
                  <div style={{ fontSize: 13, color: "var(--ink-3)" }}>
                    {s.isActive ? "In use" : "Out of use: can't be chosen, accounts keep it"} ·{" "}
                    {s.accounts} account(s)
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {(["up", "down"] as const).map((direction) => (
                    <button
                      key={direction}
                      type="button"
                      className="cta-btn ghost sm"
                      aria-label={`Move ${s.name} ${direction}`}
                      disabled={saving || i === (direction === "up" ? 0 : schools.length - 1)}
                      onClick={() => send("PATCH", { action: "move", id: s.id, direction })}
                    >
                      {direction === "up" ? "↑" : "↓"}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="cta-btn ghost sm"
                    aria-label={`Rename ${s.name}`}
                    disabled={saving}
                    onClick={() => setRenaming({ id: s.id, from: s.name, name: s.name })}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    className="cta-btn ghost sm"
                    aria-label={s.isActive ? `Take ${s.name} out of use` : `Put ${s.name} back in use`}
                    disabled={saving}
                    onClick={() => send("PATCH", { action: "use", id: s.id, isActive: !s.isActive })}
                  >
                    {s.isActive ? "Take Out of Use" : "Put Back in Use"}
                  </button>
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      <p style={{ fontSize: 14, color: "var(--ink-2)", margin: "14px 0 0" }}>
        No school chosen: {otherAccounts.none} account(s). A school that isn&apos;t on this list:{" "}
        {otherAccounts.unlisted} account(s).
      </p>
      <form onSubmit={add} style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
        <input
          className="portal-input"
          style={{ flex: 1, minWidth: 240 }}
          aria-label="Name of the school to add"
          placeholder="Name of the school to add"
          value={newName}
          maxLength={MAX_SCHOOL_LENGTH}
          onChange={(e) => setNewName(e.target.value)}
          required
        />
        <button type="submit" disabled={saving} className="cta-btn">
          Add School
        </button>
      </form>
    </section>
  );
}
