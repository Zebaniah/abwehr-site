"use client";

import Link from "next/link";
import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SummaryGrid } from "../../components/ui";

function toLocalDateTimeInput(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (item) => String(item).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toIso(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function editStateFromPatrol(patrol) {
  return {
    status: patrol.status || "",
    lifecycleState: patrol.lifecycleState || "",
    durationMinutes: patrol.effectiveDurationMinutes || patrol.durationMinutes || 0,
    startUtc: toLocalDateTimeInput(patrol.time?.startUtc || patrol.startUtc),
    endUtc: toLocalDateTimeInput(patrol.time?.endUtc || patrol.endUtc),
    route: patrol.route || "",
    notes: patrol.importedNotes || patrol.lastReason || "",
    memberNameSnapshot: patrol.memberNameSnapshot || "",
    reason: "",
  };
}

export default function PatrolsClient({ patrols, initialDetail, canEdit }) {
  const router = useRouter();
  const [recentPatrols, setRecentPatrols] = useState(patrols.recentPatrols);
  const [detail, setDetail] = useState(initialDetail);
  const [selectedPatrolId, setSelectedPatrolId] = useState(initialDetail?.patrol?.patrolId || patrols.recentPatrols[0]?.patrolId || "");
  const [isEditing, setIsEditing] = useState(false);
  const [form, setForm] = useState(() => editStateFromPatrol(initialDetail.patrol));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sortMode, setSortMode] = useState("recent");

  useEffect(() => {
    if (!detail?.patrol || detail.patrol.patrolId !== selectedPatrolId) {
      let cancelled = false;
      async function load() {
        const response = await fetch(`/api/patrols/${encodeURIComponent(selectedPatrolId)}`, { cache: "no-store" });
        if (!response.ok) return;
        const next = await response.json();
        if (cancelled) return;
        setDetail(next);
        setForm(editStateFromPatrol(next.patrol));
      }
      if (selectedPatrolId) void load();
      return () => {
        cancelled = true;
      };
    }
  }, [selectedPatrolId, detail]);

  function selectPatrol(patrolId) {
    setSelectedPatrolId(patrolId);
    setMessage("");
    setError("");
    startTransition(() => {
      router.replace(`/patrols?patrol=${encodeURIComponent(patrolId)}`);
    });
  }

  async function submitEdit(event) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    const response = await fetch(`/api/patrols/${encodeURIComponent(selectedPatrolId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patch: {
          status: form.status,
          lifecycleState: form.lifecycleState,
          durationMinutes: Number(form.durationMinutes),
          startUtc: toIso(form.startUtc),
          endUtc: toIso(form.endUtc),
          route: form.route,
          notes: form.notes,
          memberNameSnapshot: form.memberNameSnapshot,
        },
        reason: form.reason,
      }),
    });
    const body = await response.json();
    setPending(false);
    if (!response.ok) {
      setError(body.error || "Patrol update failed.");
      return;
    }
    setDetail(body);
    setForm(editStateFromPatrol(body.patrol));
    setRecentPatrols((current) => current.map((row) => (row.patrolId === body.patrol.patrolId ? body.patrol : row)));
    setIsEditing(false);
    setMessage(body.message || "Patrol updated.");
  }

  const filteredPatrols = [...recentPatrols]
    .filter((row) => {
      const lookup = search.trim().toLowerCase();
      if (!lookup) return true;
      return [
        row.patrolNumber,
        row.member?.displayName,
        row.memberNameSnapshot,
        row.participantNameSnapshot,
        row.route,
        row.status,
      ].some((value) => String(value || "").toLowerCase().includes(lookup));
    })
    .sort((a, b) => {
      if (sortMode === "duration") return Number(b.effectiveDurationMinutes || 0) - Number(a.effectiveDurationMinutes || 0);
      if (sortMode === "pilot") return String(a.member?.displayName || a.memberNameSnapshot || "").localeCompare(String(b.member?.displayName || b.memberNameSnapshot || ""));
      return String(b.loggedAtUtc || "").localeCompare(String(a.loggedAtUtc || ""));
    });
  const current = detail?.patrol;
  if (!current) return null;

  return (
    <>
      {message ? <section className="panel"><p>{message}</p></section> : null}
      {error ? <section className="panel"><p className="form-error">{error}</p></section> : null}

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Selected Patrol</p>
            <h3>{current.member?.displayName || current.memberNameSnapshot || current.participantNameSnapshot || current.patrolNumber}</h3>
          </div>
          {canEdit ? (
            <button className="button button-primary" type="button" onClick={() => setIsEditing((value) => !value)}>
              {isEditing ? "Close Editor" : "Edit"}
            </button>
          ) : null}
        </div>
        <SummaryGrid
          items={[
            { label: "Patrol number", value: current.patrolNumber || current.patrolId },
            { label: "Status", value: current.status || "unknown" },
            { label: "Lifecycle", value: current.lifecycleState || "unknown" },
            { label: "Duration", value: `${current.effectiveDurationMinutes || current.durationMinutes || 0} min` },
            { label: "Start", value: current.time?.startUtc || current.startUtc || "unknown" },
            { label: "End", value: current.time?.endUtc || current.endUtc || "unknown" },
          ]}
        />
        {detail.lastChanged ? (
          <div className="object-card">
            <strong>Last changed</strong>
            <p>{detail.lastChanged.title}</p>
            <p>{detail.lastChanged.actor || "Unknown"} · {detail.lastChanged.at || "unknown time"}</p>
            <p className="muted">{detail.lastChanged.summary || "No summary"}</p>
          </div>
        ) : null}
        {isEditing && canEdit ? (
          <form className="auth-form" onSubmit={submitEdit}>
            <div className="card-grid two-up">
              <label className="field"><span>Status</span><input value={form.status} onChange={(event) => setForm((currentForm) => ({ ...currentForm, status: event.target.value }))} /></label>
              <label className="field"><span>Lifecycle</span><input value={form.lifecycleState} onChange={(event) => setForm((currentForm) => ({ ...currentForm, lifecycleState: event.target.value }))} /></label>
              <label className="field"><span>Duration minutes</span><input type="number" min="0" value={form.durationMinutes} onChange={(event) => setForm((currentForm) => ({ ...currentForm, durationMinutes: event.target.value }))} /></label>
              <label className="field"><span>Member label</span><input value={form.memberNameSnapshot} onChange={(event) => setForm((currentForm) => ({ ...currentForm, memberNameSnapshot: event.target.value }))} /></label>
              <label className="field"><span>Start</span><input type="datetime-local" value={form.startUtc} onChange={(event) => setForm((currentForm) => ({ ...currentForm, startUtc: event.target.value }))} /></label>
              <label className="field"><span>End</span><input type="datetime-local" value={form.endUtc} onChange={(event) => setForm((currentForm) => ({ ...currentForm, endUtc: event.target.value }))} /></label>
              <label className="field field-full"><span>Route</span><input value={form.route} onChange={(event) => setForm((currentForm) => ({ ...currentForm, route: event.target.value }))} /></label>
              <label className="field field-full"><span>Notes</span><input value={form.notes} onChange={(event) => setForm((currentForm) => ({ ...currentForm, notes: event.target.value }))} /></label>
              <label className="field field-full"><span>Reason</span><input value={form.reason} required onChange={(event) => setForm((currentForm) => ({ ...currentForm, reason: event.target.value }))} /></label>
            </div>
            <div className="card-actions">
              <button className="button button-primary" disabled={pending} type="submit">{pending ? "Saving..." : "Save Patrol Changes"}</button>
              <button className="button button-secondary" type="button" onClick={() => { setForm(editStateFromPatrol(current)); setIsEditing(false); }}>Cancel</button>
            </div>
          </form>
        ) : null}

        <div className="card-grid two-up">
          <div className="card-list">
            <h4>Recent corrections</h4>
            {detail.combinedHistory.length ? detail.combinedHistory.slice(0, 10).map((item, index) => (
              <article key={`${item.kind}-${item.at}-${index}`} className="object-card">
                <strong>{item.title}</strong>
                <p>{item.actor || "Unknown"} · {item.at || "unknown time"}</p>
                <p className="muted">{item.summary || "No summary"}</p>
              </article>
            )) : <p className="muted">No corrections recorded for this patrol yet.</p>}
          </div>
          <div className="card-list">
            <h4>Current route</h4>
            <article className="object-card">
              <strong>{current.route || "No route recorded"}</strong>
              <p>{current.importedNotes || current.lastReason || "No note recorded"}</p>
              {current.member?.memberId ? <Link className="button-link" href={`/people?person=${encodeURIComponent(current.member.memberId)}`}>Open dossier view</Link> : null}
            </article>
          </div>
        </div>
      </section>

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Recent Patrols</p>
            <h3>Mission cards</h3>
          </div>
        </div>
        <div className="intel-form-grid">
          <label className="field field-full"><span>Search</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="pilot, patrol number, route, status" /></label>
          <label className="field"><span>Sort</span><select value={sortMode} onChange={(event) => setSortMode(event.target.value)}><option value="recent">Most recent</option><option value="duration">Longest duration</option><option value="pilot">Pilot name</option></select></label>
        </div>
        <div className="card-grid three-up">
          {filteredPatrols.slice(0, 30).map((row) => (
            <article key={row.patrolId} className={`object-card${row.patrolId === selectedPatrolId ? " is-selected-card" : ""}`}>
              <strong>{row.member?.displayName || row.memberNameSnapshot || row.participantNameSnapshot}</strong>
              <p>{row.patrolNumber} · {row.member?.squadron || "unknown squadron"}</p>
              <p>{row.effectiveDurationMinutes} minutes</p>
              <div className="card-actions">
                <button className="button button-secondary" type="button" onClick={() => selectPatrol(row.patrolId)}>Open</button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
