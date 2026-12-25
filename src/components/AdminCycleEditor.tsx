"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type {
  CycleAgendaItem,
  CycleKeynote,
  CyclePrize,
  CycleTimelineItem,
} from "@/db/schema";
import { isoToDatetimeLocalValue } from "@/lib/domain/admin";

export interface AdminCycleData {
  id: string;
  slug: string;
  year: number;
  title: string;
  isActive: boolean;
  phase: string;
  venue: string;
  finalDateLabel: string;
  finalDayShort: string;
  finalDaySub: string;
  finalMetaLine: string;
  pitchFormatLabel: string;
  opensAt: string | null;
  deadlineAt: string | null;
  finalistsAnnouncedAt: string | null;
  finalEventAt: string | null;
  maxSlides: number;
  maxTeamSize: number;
  maxFinalists: number;
  existingBusinessCapUsd: number;
  prizes: CyclePrize[];
  timeline: CycleTimelineItem[];
  agenda: CycleAgendaItem[];
  keynote: CycleKeynote | null;
  peoplesChoiceOpen: boolean;
  resultsPublished: boolean;
}

interface AdminCycleEditorProps {
  tenantSlug: string;
  cycle: AdminCycleData;
  onSaved: (updated: AdminCycleData, message: string) => void;
  onError: (msg: string) => void;
}

function localInputToIso(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function AdminCycleEditor({
  tenantSlug,
  cycle,
  onSaved,
  onError,
}: AdminCycleEditorProps) {
  const [title, setTitle] = useState(cycle.title);
  const [venue, setVenue] = useState(cycle.venue);
  const [opensAt, setOpensAt] = useState(isoToDatetimeLocalValue(cycle.opensAt));
  const [deadlineAt, setDeadlineAt] = useState(
    isoToDatetimeLocalValue(cycle.deadlineAt)
  );
  const [finalistsAnnouncedAt, setFinalistsAnnouncedAt] = useState(
    isoToDatetimeLocalValue(cycle.finalistsAnnouncedAt)
  );
  const [finalEventAt, setFinalEventAt] = useState(
    isoToDatetimeLocalValue(cycle.finalEventAt)
  );
  const [finalDateLabel, setFinalDateLabel] = useState(cycle.finalDateLabel);
  const [finalDayShort, setFinalDayShort] = useState(cycle.finalDayShort);
  const [finalDaySub, setFinalDaySub] = useState(cycle.finalDaySub);
  const [finalMetaLine, setFinalMetaLine] = useState(cycle.finalMetaLine);
  const [pitchFormatLabel, setPitchFormatLabel] = useState(
    cycle.pitchFormatLabel
  );
  const [maxSlides, setMaxSlides] = useState(String(cycle.maxSlides));
  const [maxTeamSize, setMaxTeamSize] = useState(String(cycle.maxTeamSize));
  const [maxFinalists, setMaxFinalists] = useState(String(cycle.maxFinalists));

  const [keynoteName, setKeynoteName] = useState(cycle.keynote?.name ?? "");
  const [keynoteRole, setKeynoteRole] = useState(cycle.keynote?.role ?? "");
  const [keynotePhotoUrl, setKeynotePhotoUrl] = useState(
    cycle.keynote?.photoUrl ?? ""
  );

  const [prizes, setPrizes] = useState<CyclePrize[]>(cycle.prizes || []);
  const [timeline, setTimeline] = useState<CycleTimelineItem[]>(
    cycle.timeline || []
  );
  const [agenda, setAgenda] = useState<CycleAgendaItem[]>(cycle.agenda || []);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTitle(cycle.title);
    setVenue(cycle.venue);
    setOpensAt(isoToDatetimeLocalValue(cycle.opensAt));
    setDeadlineAt(isoToDatetimeLocalValue(cycle.deadlineAt));
    setFinalistsAnnouncedAt(isoToDatetimeLocalValue(cycle.finalistsAnnouncedAt));
    setFinalEventAt(isoToDatetimeLocalValue(cycle.finalEventAt));
    setFinalDateLabel(cycle.finalDateLabel);
    setFinalDayShort(cycle.finalDayShort);
    setFinalDaySub(cycle.finalDaySub);
    setFinalMetaLine(cycle.finalMetaLine);
    setPitchFormatLabel(cycle.pitchFormatLabel);
    setMaxSlides(String(cycle.maxSlides));
    setMaxTeamSize(String(cycle.maxTeamSize));
    setMaxFinalists(String(cycle.maxFinalists));
    setKeynoteName(cycle.keynote?.name ?? "");
    setKeynoteRole(cycle.keynote?.role ?? "");
    setKeynotePhotoUrl(cycle.keynote?.photoUrl ?? "");
    setPrizes(cycle.prizes || []);
    setTimeline(cycle.timeline || []);
    setAgenda(cycle.agenda || []);
  }, [cycle]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const cleanedKeynote: CycleKeynote | null = keynoteName.trim()
        ? {
            name: keynoteName.trim(),
            role: keynoteRole.trim(),
            ...(keynotePhotoUrl.trim()
              ? { photoUrl: keynotePhotoUrl.trim() }
              : {}),
          }
        : null;

      const payload = {
        cycleId: cycle.id,
        title: title.trim(),
        venue: venue.trim(),
        opensAt: localInputToIso(opensAt),
        deadlineAt: localInputToIso(deadlineAt),
        finalistsAnnouncedAt: localInputToIso(finalistsAnnouncedAt),
        finalEventAt: localInputToIso(finalEventAt),
        finalDateLabel: finalDateLabel.trim(),
        finalDayShort: finalDayShort.trim(),
        finalDaySub: finalDaySub.trim(),
        finalMetaLine: finalMetaLine.trim(),
        pitchFormatLabel: pitchFormatLabel.trim(),
        maxSlides: Number(maxSlides) || cycle.maxSlides,
        maxTeamSize: Number(maxTeamSize) || cycle.maxTeamSize,
        maxFinalists: Number(maxFinalists) || cycle.maxFinalists,
        keynote: cleanedKeynote,
        prizes: prizes
          .filter((p) => p.rank.trim() && p.title.trim())
          .map((p) => ({
            ...p,
            rank: p.rank.trim(),
            title: p.title.trim(),
            placeLabel: p.placeLabel.trim(),
            amount: p.amount.trim(),
            description: p.description.trim(),
          })),
        timeline: timeline
          .filter((t) => t.dateLabel.trim() && t.title.trim())
          .map((t) => ({
            ...t,
            dateLabel: t.dateLabel.trim(),
            subLabel: t.subLabel.trim(),
            title: t.title.trim(),
            description: t.description.trim(),
          })),
        agenda: agenda
          .filter((a) => a.time.trim() && a.title.trim())
          .map((a) => ({
            ...a,
            time: a.time.trim(),
            title: a.title.trim(),
            ...(a.detail?.trim() ? { detail: a.detail.trim() } : {}),
          })),
      };

      const res = await fetch(`/api/tenants/${tenantSlug}/admin/cycles`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        onError(data.error || "Could not save cycle settings.");
        return;
      }
      onSaved(data.cycle, `Saved ${cycle.year} cycle configuration.`);
    } catch {
      onError("Network error while saving cycle configuration.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSave}
      className="portal-card"
      style={{ display: "grid", gap: 20 }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div className="mono-tag">Runbook §1 Configuration</div>
          <h2
            className="font-display"
            style={{ fontSize: 30, color: "var(--navy)", margin: "4px 0 0" }}
          >
            Edit Cycle Details ({cycle.year})
          </h2>
        </div>
        <button type="submit" disabled={saving} className="cta-btn">
          {saving ? "Saving..." : "Save Cycle Configuration"}
        </button>
      </div>

      {/* Core & Dates */}
      <div className="portal-two-col">
        <div>
          <label className="portal-label">Cycle Title</label>
          <input
            className="portal-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="portal-label">Venue</label>
          <input
            className="portal-input"
            value={venue}
            onChange={(e) => setVenue(e.target.value)}
            placeholder="Diablo Room · Pleasant Hill campus"
          />
        </div>
      </div>

      <div className="portal-two-col">
        <div>
          <label className="portal-label">Applications Open (opensAt)</label>
          <input
            type="datetime-local"
            className="portal-input"
            value={opensAt}
            onChange={(e) => setOpensAt(e.target.value)}
          />
        </div>
        <div>
          <label className="portal-label">Application Deadline (deadlineAt)</label>
          <input
            type="datetime-local"
            className="portal-input"
            value={deadlineAt}
            onChange={(e) => setDeadlineAt(e.target.value)}
          />
        </div>
        <div>
          <label className="portal-label">Finalists Announced (finalistsAnnouncedAt)</label>
          <input
            type="datetime-local"
            className="portal-input"
            value={finalistsAnnouncedAt}
            onChange={(e) => setFinalistsAnnouncedAt(e.target.value)}
          />
        </div>
        <div>
          <label className="portal-label">Live Final Event (finalEventAt)</label>
          <input
            type="datetime-local"
            className="portal-input"
            value={finalEventAt}
            onChange={(e) => setFinalEventAt(e.target.value)}
          />
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 12,
        }}
      >
        <div>
          <label className="portal-label">Hero Day Short</label>
          <input
            className="portal-input"
            value={finalDayShort}
            onChange={(e) => setFinalDayShort(e.target.value)}
            placeholder="Nov 19"
          />
        </div>
        <div>
          <label className="portal-label">Hero Day Sublabel</label>
          <input
            className="portal-input"
            value={finalDaySub}
            onChange={(e) => setFinalDaySub(e.target.value)}
            placeholder="Friday · 2027"
          />
        </div>
        <div>
          <label className="portal-label">Final Date Label</label>
          <input
            className="portal-input"
            value={finalDateLabel}
            onChange={(e) => setFinalDateLabel(e.target.value)}
            placeholder="Fri · Nov 19, 2027 · 9:00am"
          />
        </div>
        <div>
          <label className="portal-label">Max Slides / Team / Finalists</label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
            <input
              type="number"
              min={1}
              max={100}
              className="portal-input"
              title="Max Slides"
              value={maxSlides}
              onChange={(e) => setMaxSlides(e.target.value)}
            />
            <input
              type="number"
              min={1}
              max={20}
              className="portal-input"
              title="Max Team Size"
              value={maxTeamSize}
              onChange={(e) => setMaxTeamSize(e.target.value)}
            />
            <input
              type="number"
              min={1}
              max={50}
              className="portal-input"
              title="Max Finalists"
              value={maxFinalists}
              onChange={(e) => setMaxFinalists(e.target.value)}
            />
          </div>
        </div>
      </div>

      <div className="portal-two-col">
        <div>
          <label className="portal-label">Final Meta Line (Archive / Agenda Header)</label>
          <input
            className="portal-input"
            value={finalMetaLine}
            onChange={(e) => setFinalMetaLine(e.target.value)}
          />
        </div>
        <div>
          <label className="portal-label">Pitch Format Label</label>
          <input
            className="portal-input"
            value={pitchFormatLabel}
            onChange={(e) => setPitchFormatLabel(e.target.value)}
          />
        </div>
      </div>

      {/* Keynote */}
      <div
        style={{
          borderTop: "1px solid var(--rule)",
          paddingTop: 14,
          display: "grid",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span className="portal-label" style={{ margin: 0 }}>
            Keynote Speaker (leave Name blank to clear)
          </span>
          {keynoteName && (
            <button
              type="button"
              onClick={() => {
                setKeynoteName("");
                setKeynoteRole("");
                setKeynotePhotoUrl("");
              }}
              className="cta-btn ghost sm"
            >
              Clear Keynote
            </button>
          )}
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            gap: 10,
          }}
        >
          <input
            className="portal-input"
            placeholder="Speaker name"
            value={keynoteName}
            onChange={(e) => setKeynoteName(e.target.value)}
          />
          <input
            className="portal-input"
            placeholder="Title / organization"
            value={keynoteRole}
            onChange={(e) => setKeynoteRole(e.target.value)}
          />
          <input
            className="portal-input"
            placeholder="Photo URL (optional)"
            value={keynotePhotoUrl}
            onChange={(e) => setKeynotePhotoUrl(e.target.value)}
          />
        </div>
      </div>

      {/* Prizes */}
      <div
        style={{
          borderTop: "1px solid var(--rule)",
          paddingTop: 14,
          display: "grid",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span className="portal-label" style={{ margin: 0 }}>
            Prizes ({prizes.length})
          </span>
          <button
            type="button"
            className="cta-btn ghost sm"
            onClick={() =>
              setPrizes([
                ...prizes,
                {
                  rank: "honorable",
                  placeLabel: "Award",
                  amount: "100",
                  title: "New Prize",
                  description: "",
                },
              ])
            }
          >
            <Plus size={14} /> Add Prize
          </button>
        </div>
        {prizes.map((p, idx) => (
          <div
            key={idx}
            style={{
              background: "var(--bone)",
              border: "1px solid var(--rule)",
              padding: 12,
              display: "grid",
              gap: 8,
            }}
          >
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "110px 110px 1fr 1fr auto",
                gap: 8,
                alignItems: "center",
              }}
            >
              <input
                className="portal-input"
                placeholder="Rank (1st)"
                value={p.rank}
                onChange={(e) => {
                  const next = [...prizes];
                  next[idx] = { ...p, rank: e.target.value };
                  setPrizes(next);
                }}
              />
              <input
                className="portal-input"
                placeholder="Amount"
                value={p.amount}
                onChange={(e) => {
                  const next = [...prizes];
                  next[idx] = { ...p, amount: e.target.value };
                  setPrizes(next);
                }}
              />
              <input
                className="portal-input"
                placeholder="Place label"
                value={p.placeLabel}
                onChange={(e) => {
                  const next = [...prizes];
                  next[idx] = { ...p, placeLabel: e.target.value };
                  setPrizes(next);
                }}
              />
              <input
                className="portal-input"
                placeholder="Title"
                value={p.title}
                onChange={(e) => {
                  const next = [...prizes];
                  next[idx] = { ...p, title: e.target.value };
                  setPrizes(next);
                }}
              />
              <button
                type="button"
                aria-label="Remove prize"
                onClick={() => setPrizes(prizes.filter((_, i) => i !== idx))}
                style={{
                  height: 40,
                  width: 40,
                  border: "1px solid var(--rule)",
                  background: "#fff",
                  color: "#991b1b",
                  cursor: "pointer",
                  display: "grid",
                  placeItems: "center",
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
            <input
              className="portal-input"
              placeholder="Prize description"
              value={p.description}
              onChange={(e) => {
                const next = [...prizes];
                next[idx] = { ...p, description: e.target.value };
                setPrizes(next);
              }}
            />
          </div>
        ))}
      </div>

      {/* Timeline */}
      <div
        style={{
          borderTop: "1px solid var(--rule)",
          paddingTop: 14,
          display: "grid",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span className="portal-label" style={{ margin: 0 }}>
            Season Timeline ({timeline.length})
          </span>
          <button
            type="button"
            className="cta-btn ghost sm"
            onClick={() =>
              setTimeline([
                ...timeline,
                {
                  dateLabel: "TBD",
                  subLabel: "Milestone",
                  title: "New milestone",
                  description: "",
                },
              ])
            }
          >
            <Plus size={14} /> Add Milestone
          </button>
        </div>
        {timeline.map((t, idx) => (
          <div
            key={idx}
            style={{
              background: "var(--bone)",
              border: "1px solid var(--rule)",
              padding: 12,
              display: "grid",
              gap: 8,
            }}
          >
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "140px 140px 1fr auto",
                gap: 8,
                alignItems: "center",
              }}
            >
              <input
                className="portal-input"
                placeholder="Date label"
                value={t.dateLabel}
                onChange={(e) => {
                  const next = [...timeline];
                  next[idx] = { ...t, dateLabel: e.target.value };
                  setTimeline(next);
                }}
              />
              <input
                className="portal-input"
                placeholder="Sub-label"
                value={t.subLabel}
                onChange={(e) => {
                  const next = [...timeline];
                  next[idx] = { ...t, subLabel: e.target.value };
                  setTimeline(next);
                }}
              />
              <input
                className="portal-input"
                placeholder="Milestone title"
                value={t.title}
                onChange={(e) => {
                  const next = [...timeline];
                  next[idx] = { ...t, title: e.target.value };
                  setTimeline(next);
                }}
              />
              <button
                type="button"
                aria-label="Remove timeline item"
                onClick={() => setTimeline(timeline.filter((_, i) => i !== idx))}
                style={{
                  height: 40,
                  width: 40,
                  border: "1px solid var(--rule)",
                  background: "#fff",
                  color: "#991b1b",
                  cursor: "pointer",
                  display: "grid",
                  placeItems: "center",
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
            <input
              className="portal-input"
              placeholder="Description"
              value={t.description}
              onChange={(e) => {
                const next = [...timeline];
                next[idx] = { ...t, description: e.target.value };
                setTimeline(next);
              }}
            />
          </div>
        ))}
      </div>

      {/* Agenda */}
      <div
        style={{
          borderTop: "1px solid var(--rule)",
          paddingTop: 14,
          display: "grid",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span className="portal-label" style={{ margin: 0 }}>
            Final-Day Agenda ({agenda.length})
          </span>
          <button
            type="button"
            className="cta-btn ghost sm"
            onClick={() =>
              setAgenda([
                ...agenda,
                { time: "10:00am", title: "Session title", detail: "" },
              ])
            }
          >
            <Plus size={14} /> Add Agenda Item
          </button>
        </div>
        {agenda.map((a, idx) => (
          <div
            key={idx}
            style={{
              background: "var(--bone)",
              border: "1px solid var(--rule)",
              padding: 10,
              display: "grid",
              gridTemplateColumns: "130px 1fr 1fr auto",
              gap: 8,
              alignItems: "center",
            }}
          >
            <input
              className="portal-input"
              placeholder="9:00am"
              value={a.time}
              onChange={(e) => {
                const next = [...agenda];
                next[idx] = { ...a, time: e.target.value };
                setAgenda(next);
              }}
            />
            <input
              className="portal-input"
              placeholder="Title"
              value={a.title}
              onChange={(e) => {
                const next = [...agenda];
                next[idx] = { ...a, title: e.target.value };
                setAgenda(next);
              }}
            />
            <input
              className="portal-input"
              placeholder="Optional detail"
              value={a.detail ?? ""}
              onChange={(e) => {
                const next = [...agenda];
                next[idx] = { ...a, detail: e.target.value };
                setAgenda(next);
              }}
            />
            <button
              type="button"
              aria-label="Remove agenda item"
              onClick={() => setAgenda(agenda.filter((_, i) => i !== idx))}
              style={{
                height: 40,
                width: 40,
                border: "1px solid var(--rule)",
                background: "#fff",
                color: "#991b1b",
                cursor: "pointer",
                display: "grid",
                placeItems: "center",
              }}
            >
              <Trash2 size={15} />
            </button>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button type="submit" disabled={saving} className="cta-btn">
          {saving ? "Saving..." : "Save Cycle Configuration"}
        </button>
      </div>
    </form>
  );
}
