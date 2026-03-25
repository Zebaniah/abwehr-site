"use client";

import Link from "next/link";
import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { StatusChip, SummaryGrid } from "../../components/ui";

function editStateFromForce(force) {
  return {
    tag: force.tag || "",
    force: force.force || "",
    ownerStatus: force.ownerStatus || "",
    color: force.color || "",
    aliases: Array.isArray(force.aliases) ? force.aliases.join(", ") : "",
    notes: force.notes || "",
    reason: "",
  };
}

export default function ForcesClient({ initialForces, initialDetail, canEdit }) {
  const router = useRouter();
  const [forces, setForces] = useState(initialForces);
  const [detail, setDetail] = useState(initialDetail);
  const [selectedTag, setSelectedTag] = useState(initialDetail?.force?.tag || initialForces[0]?.tag || "");
  const [isEditing, setIsEditing] = useState(false);
  const [form, setForm] = useState(() => editStateFromForce(initialDetail.force));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sortMode, setSortMode] = useState("pressure");

  useEffect(() => {
    if (!detail?.force || detail.force.tag !== selectedTag) {
      let cancelled = false;
      async function load() {
        const response = await fetch(`/api/forces/${encodeURIComponent(selectedTag)}`, { cache: "no-store" });
        if (!response.ok) return;
        const next = await response.json();
        if (cancelled) return;
        setDetail(next);
        setForm(editStateFromForce(next.force));
      }
      if (selectedTag) void load();
      return () => {
        cancelled = true;
      };
    }
  }, [selectedTag, detail]);

  function selectForce(tag) {
    setSelectedTag(tag);
    setMessage("");
    setError("");
    startTransition(() => {
      router.replace(`/forces?tag=${encodeURIComponent(tag)}`);
    });
  }

  async function submitEdit(event) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    const response = await fetch(`/api/forces/${encodeURIComponent(selectedTag)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patch: {
          tag: form.tag,
          force: form.force,
          ownerStatus: form.ownerStatus,
          color: form.color,
          aliases: form.aliases,
          notes: form.notes,
        },
        reason: form.reason,
      }),
    });
    const body = await response.json();
    setPending(false);
    if (!response.ok) {
      setError(body.error || "Force update failed.");
      return;
    }
    setDetail(body);
    setForm(editStateFromForce(body.force));
    setForces((current) => current.map((row) => (row.tag === selectedTag ? body.force : row)));
    setSelectedTag(body.force.tag);
    setIsEditing(false);
    setMessage(body.message || "Force updated.");
    startTransition(() => {
      router.replace(`/forces?tag=${encodeURIComponent(body.force.tag)}`);
    });
  }

  const filteredForces = [...forces]
    .filter((force) => {
      const lookup = search.trim().toLowerCase();
      if (!lookup) return true;
      return [
        force.tag,
        force.force,
        ...(Array.isArray(force.aliases) ? force.aliases : []),
      ].some((value) => String(value || "").toLowerCase().includes(lookup));
    })
    .sort((a, b) => {
      if (sortMode === "name") return String(a.force || "").localeCompare(String(b.force || ""));
      if (sortMode === "tag") return String(a.tag || "").localeCompare(String(b.tag || ""));
      if (sortMode === "bases") return Number(b.bases?.length || 0) - Number(a.bases?.length || 0);
      return Number(b.pressure || 0) - Number(a.pressure || 0);
    });
  const current = detail?.force;
  if (!current) return null;

  return (
    <>
      {message ? <section className="panel"><p>{message}</p></section> : null}
      {error ? <section className="panel"><p className="form-error">{error}</p></section> : null}

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Selected Force</p>
            <h3>{current.tag} · {current.force}</h3>
          </div>
          {canEdit ? (
            <button className="button button-primary" type="button" onClick={() => setIsEditing((value) => !value)}>
              {isEditing ? "Close Editor" : "Edit"}
            </button>
          ) : null}
        </div>

        <div className="tag-row">
          <StatusChip tone={current.ownerStatus === "friendly" ? "ok" : current.ownerStatus === "hostile" ? "danger" : "neutral"}>
            {current.ownerStatus || "unknown"}
          </StatusChip>
          <StatusChip tone="neutral">{current.pressureLevel}</StatusChip>
          <StatusChip tone="neutral">{current.players.length} live</StatusChip>
        </div>

        <SummaryGrid
          items={[
            { label: "Territories", value: current.territories.length },
            { label: "Countries", value: current.countries?.length || current.territories.length },
            { label: "Bases", value: current.bases.length },
            { label: "Damaged bases", value: current.damagedBases.length },
            { label: "Aliases", value: current.aliases?.length || 0 },
            { label: "Pressure", value: current.pressureLevel },
            { label: "Updated", value: current.updatedAtUtc || "unknown" },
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
              <label className="field"><span>Canonical tag</span><input value={form.tag} onChange={(event) => setForm((currentForm) => ({ ...currentForm, tag: event.target.value.toUpperCase() }))} /></label>
              <label className="field"><span>Force name</span><input value={form.force} onChange={(event) => setForm((currentForm) => ({ ...currentForm, force: event.target.value }))} /></label>
              <label className="field"><span>Owner status</span><input value={form.ownerStatus} onChange={(event) => setForm((currentForm) => ({ ...currentForm, ownerStatus: event.target.value }))} /></label>
              <label className="field"><span>Color</span><input value={form.color} onChange={(event) => setForm((currentForm) => ({ ...currentForm, color: event.target.value }))} /></label>
              <label className="field field-full"><span>Aliases</span><input value={form.aliases} onChange={(event) => setForm((currentForm) => ({ ...currentForm, aliases: event.target.value }))} /></label>
              <label className="field field-full"><span>Notes</span><input value={form.notes} onChange={(event) => setForm((currentForm) => ({ ...currentForm, notes: event.target.value }))} /></label>
              <label className="field field-full"><span>Reason</span><input value={form.reason} required onChange={(event) => setForm((currentForm) => ({ ...currentForm, reason: event.target.value }))} /></label>
            </div>
            <div className="card-actions">
              <button className="button button-primary" disabled={pending} type="submit">{pending ? "Saving..." : "Save Force Changes"}</button>
              <button className="button button-secondary" type="button" onClick={() => { setForm(editStateFromForce(current)); setIsEditing(false); }}>Cancel</button>
            </div>
          </form>
        ) : null}

        <div className="card-grid two-up">
          <div className="card-list">
            <h4>Territories</h4>
            {current.territories.length ? current.territories.slice(0, 8).map((territory) => (
              <article key={territory.country} className="object-card">
                <strong>{territory.country}</strong>
                <p>{territory.ownerStatus || "unknown"}</p>
              </article>
            )) : <p className="muted">No territories tied to this force right now.</p>}
          </div>
          <div className="card-list">
            <h4>Country Summary</h4>
            {current.countries?.length ? current.countries.slice(0, 12).map((country) => (
              <article key={country} className="object-card">
                <strong>{country}</strong>
              </article>
            )) : <p className="muted">No country ownership mapped for this force yet.</p>}
          </div>
        </div>

        <div className="card-grid two-up">
          <div className="card-list">
            <h4>Change trail</h4>
            {detail.combinedHistory.length ? detail.combinedHistory.slice(0, 10).map((item, index) => (
              <article key={`${item.kind}-${item.at}-${index}`} className="object-card">
                <strong>{item.title}</strong>
                <p>{item.actor || "Unknown"} · {item.at || "unknown time"}</p>
                <p className="muted">{item.summary || "No summary"}</p>
              </article>
            )) : <p className="muted">No recorded change trail for this force yet.</p>}
            <article className="object-card">
              <strong>Cross-links</strong>
              <Link className="button-link" href={`/validation?force=${encodeURIComponent(current.tag)}`}>Open validation queue</Link>
            </article>
          </div>
        </div>
      </section>

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Registry</p>
            <h3>Force board</h3>
          </div>
        </div>
        <div className="intel-form-grid">
          <label className="field field-full"><span>Search</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="tag, force, alias" /></label>
          <label className="field"><span>Sort</span><select value={sortMode} onChange={(event) => setSortMode(event.target.value)}><option value="pressure">Pressure</option><option value="name">Name</option><option value="tag">Tag</option><option value="bases">Base count</option></select></label>
        </div>
        <div className="card-grid three-up">
          {filteredForces.map((force) => (
            <article key={force.tag} className={`object-card${force.tag === selectedTag ? " is-selected-card" : ""}`}>
              <div className="card-header-row">
                <strong>{force.tag}</strong>
                <StatusChip tone={force.ownerStatus === "friendly" ? "ok" : force.ownerStatus === "hostile" ? "danger" : "neutral"}>
                  {force.pressureLevel}
                </StatusChip>
              </div>
              <p>{force.force}</p>
              <div className="tag-row">
                <StatusChip tone="neutral">{force.territories.length} territories</StatusChip>
                <StatusChip tone="neutral">{force.bases.length} bases</StatusChip>
                <StatusChip tone="neutral">{force.players.length} live</StatusChip>
              </div>
              <div className="card-actions">
                <button className="button button-secondary" type="button" onClick={() => selectForce(force.tag)}>Open</button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
