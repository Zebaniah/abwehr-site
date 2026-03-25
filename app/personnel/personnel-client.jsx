"use client";

import Link from "next/link";
import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SummaryGrid } from "../../components/ui";

function editStateFromMember(member) {
  return {
    displayName: member.displayName || "",
    serverName: member.displayName || "",
    callsign: member.callsign || "",
    rank: member.rank || "",
    squadron: member.squadron || "",
    specialty: member.specialty || "",
    inForce: Boolean(member.inForce),
    onLeave: Boolean(member.onLeave),
    training: member.training || "",
    certs: member.certs || "",
    infringements: member.infringements || "",
    dueForPromotion: member.dueForPromotion || "",
    reason: "",
  };
}

export default function PersonnelClient({ personnel, initialDetail, canEdit }) {
  const router = useRouter();
  const [roster, setRoster] = useState(personnel.roster);
  const [detail, setDetail] = useState(initialDetail);
  const [selectedMemberId, setSelectedMemberId] = useState(initialDetail?.member?.memberId || personnel.roster[0]?.memberId || "");
  const [isEditing, setIsEditing] = useState(false);
  const [form, setForm] = useState(() => editStateFromMember(initialDetail.member));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sortMode, setSortMode] = useState("rank");

  useEffect(() => {
    if (!detail?.member || detail.member.memberId !== selectedMemberId) {
      let cancelled = false;
      async function load() {
        const response = await fetch(`/api/personnel/${encodeURIComponent(selectedMemberId)}`, { cache: "no-store" });
        if (!response.ok) return;
        const next = await response.json();
        if (cancelled) return;
        setDetail(next);
        setForm(editStateFromMember(next.member));
      }
      if (selectedMemberId) void load();
      return () => {
        cancelled = true;
      };
    }
  }, [selectedMemberId, detail]);

  function selectMember(memberId) {
    setSelectedMemberId(memberId);
    setMessage("");
    setError("");
    startTransition(() => {
      router.replace(`/personnel?member=${encodeURIComponent(memberId)}`);
    });
  }

  async function submitEdit(event) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    const response = await fetch(`/api/personnel/${encodeURIComponent(selectedMemberId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patch: {
          displayName: form.displayName,
          serverName: form.serverName,
          callsign: form.callsign,
          rank: form.rank,
          squadron: form.squadron,
          specialty: form.specialty,
          inForce: form.inForce,
          onLeave: form.onLeave,
          training: form.training,
          certs: form.certs,
          infringements: form.infringements,
          dueForPromotion: form.dueForPromotion,
        },
        reason: form.reason,
      }),
    });
    const body = await response.json();
    setPending(false);
    if (!response.ok) {
      setError(body.error || "Personnel update failed.");
      return;
    }
    setDetail(body);
    setForm(editStateFromMember(body.member));
    setRoster((current) => current.map((row) => (row.memberId === body.member.memberId ? body.member : row)));
    setIsEditing(false);
    setMessage(body.message || "Personnel record updated.");
  }

  const filteredRoster = [...roster]
    .filter((member) => {
      const lookup = search.trim().toLowerCase();
      if (!lookup) return true;
      return [
        member.displayName,
        member.rank,
        member.squadron,
        member.specialty,
        member.callsign,
      ].some((value) => String(value || "").toLowerCase().includes(lookup));
    })
    .sort((a, b) => {
      if (sortMode === "name") return String(a.displayName || "").localeCompare(String(b.displayName || ""));
      if (sortMode === "squadron") return String(a.squadron || "").localeCompare(String(b.squadron || "")) || String(a.displayName || "").localeCompare(String(b.displayName || ""));
      if (sortMode === "patrols") return Number(b.patrolsTotal || 0) - Number(a.patrolsTotal || 0);
      return String(a.rank || "").localeCompare(String(b.rank || "")) || String(a.displayName || "").localeCompare(String(b.displayName || ""));
    });
  const current = detail?.member;
  if (!current) return null;

  return (
    <>
      {message ? <section className="panel"><p>{message}</p></section> : null}
      {error ? <section className="panel"><p className="form-error">{error}</p></section> : null}

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Selected Member</p>
            <h3>{current.displayName}</h3>
          </div>
          {canEdit ? (
            <button className="button button-primary" type="button" onClick={() => setIsEditing((value) => !value)}>
              {isEditing ? "Close Editor" : "Edit"}
            </button>
          ) : null}
        </div>
        <SummaryGrid
          items={[
            { label: "Rank", value: current.rank || "unknown" },
            { label: "Squadron", value: current.squadron || "unassigned" },
            { label: "Specialty", value: current.specialty || "unknown" },
            { label: "Time zone", value: current.timezone || "unknown" },
            { label: "In force", value: current.inForce ? "yes" : "no" },
            { label: "On leave", value: current.onLeave ? "yes" : "no" },
            { label: "Patrols", value: `${current.patrolsMonth} month · ${current.patrolsTotal} total` },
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
              <label className="field"><span>Display name</span><input value={form.displayName} onChange={(event) => setForm((currentForm) => ({ ...currentForm, displayName: event.target.value }))} /></label>
              <label className="field"><span>Server name</span><input value={form.serverName} onChange={(event) => setForm((currentForm) => ({ ...currentForm, serverName: event.target.value }))} /></label>
              <label className="field"><span>Callsign</span><input value={form.callsign} onChange={(event) => setForm((currentForm) => ({ ...currentForm, callsign: event.target.value }))} /></label>
              <label className="field"><span>Rank</span><input value={form.rank} onChange={(event) => setForm((currentForm) => ({ ...currentForm, rank: event.target.value }))} /></label>
              <label className="field"><span>Squadron</span><input value={form.squadron} onChange={(event) => setForm((currentForm) => ({ ...currentForm, squadron: event.target.value }))} /></label>
              <label className="field"><span>Specialty</span><input value={form.specialty} onChange={(event) => setForm((currentForm) => ({ ...currentForm, specialty: event.target.value }))} /></label>
              <label className="intel-toggle"><input type="checkbox" checked={form.inForce} onChange={(event) => setForm((currentForm) => ({ ...currentForm, inForce: event.target.checked }))} />In force</label>
              <label className="intel-toggle"><input type="checkbox" checked={form.onLeave} onChange={(event) => setForm((currentForm) => ({ ...currentForm, onLeave: event.target.checked }))} />On leave</label>
              <label className="field field-full"><span>Training</span><input value={form.training} onChange={(event) => setForm((currentForm) => ({ ...currentForm, training: event.target.value }))} /></label>
              <label className="field field-full"><span>Certs</span><input value={form.certs} onChange={(event) => setForm((currentForm) => ({ ...currentForm, certs: event.target.value }))} /></label>
              <label className="field field-full"><span>Infringements</span><input value={form.infringements} onChange={(event) => setForm((currentForm) => ({ ...currentForm, infringements: event.target.value }))} /></label>
              <label className="field field-full"><span>Promotion status</span><input value={form.dueForPromotion} onChange={(event) => setForm((currentForm) => ({ ...currentForm, dueForPromotion: event.target.value }))} /></label>
              <label className="field field-full"><span>Reason</span><input value={form.reason} required onChange={(event) => setForm((currentForm) => ({ ...currentForm, reason: event.target.value }))} /></label>
            </div>
            <div className="card-actions">
              <button className="button button-primary" disabled={pending} type="submit">{pending ? "Saving..." : "Save Personnel Changes"}</button>
              <button className="button button-secondary" type="button" onClick={() => { setForm(editStateFromMember(current)); setIsEditing(false); }}>Cancel</button>
            </div>
          </form>
        ) : null}

        <div className="card-grid two-up">
          <div className="card-list">
            <h4>Change trail</h4>
            {detail.combinedHistory.length ? detail.combinedHistory.slice(0, 10).map((item, index) => (
              <article key={`${item.kind}-${item.at}-${index}`} className="object-card">
                <strong>{item.title}</strong>
                <p>{item.actor || "Unknown"} · {item.at || "unknown time"}</p>
                <p className="muted">{item.summary || "No summary"}</p>
              </article>
            )) : <p className="muted">No recorded change trail for this member yet.</p>}
          </div>
          <div className="card-list">
            <h4>Current flags</h4>
            <article className="object-card">
              <strong>Training</strong>
              <p>{current.training || "none recorded"}</p>
              <p className="muted">{current.certs || "no cert text"}</p>
            </article>
            <article className="object-card">
              <strong>Time zone</strong>
              <p>{current.timezone || "No timezone recorded"}</p>
            </article>
            <article className="object-card">
              <strong>Admin watch</strong>
              <p>{current.infringements || "no watch flags"}</p>
              <p className="muted">{current.dueForPromotion || "no promotion note"}</p>
            </article>
            <article className="object-card">
              <strong>Dossier</strong>
              <Link className="button-link" href={`/people?person=${encodeURIComponent(current.memberId)}`}>Open person dossier</Link>
            </article>
          </div>
        </div>
      </section>

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Roster Cards</p>
            <h3>Personnel directory</h3>
          </div>
        </div>
        <div className="intel-form-grid">
          <label className="field field-full"><span>Search</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="name, rank, squadron, callsign" /></label>
          <label className="field"><span>Sort</span><select value={sortMode} onChange={(event) => setSortMode(event.target.value)}><option value="rank">Rank</option><option value="name">Name</option><option value="squadron">Squadron</option><option value="patrols">Patrols</option></select></label>
        </div>
        <div className="card-grid three-up">
          {filteredRoster.slice(0, 80).map((member) => (
            <article key={member.memberId} className={`object-card${member.memberId === selectedMemberId ? " is-selected-card" : ""}`}>
              <strong>{member.displayName}</strong>
              <p>{member.rank || "unknown rank"} · {member.squadron || "unassigned"}</p>
              <p className="muted">{member.specialty || "unknown specialty"}</p>
              <p className="muted">{member.timezone ? `UTC${member.timezone.startsWith("-") ? "" : "+"}${member.timezone}` : "timezone unknown"}</p>
              <div className="card-actions">
                <button className="button button-secondary" type="button" onClick={() => selectMember(member.memberId)}>Open</button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
