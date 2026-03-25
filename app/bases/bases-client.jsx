"use client";

import Link from "next/link";
import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { StatusChip, SummaryGrid } from "../../components/ui";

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

function editStateFromBase(base) {
  return {
    currentOwnerTag: base.currentOwnerTag || "",
    currentOwnerCountry: base.currentOwnerCountry || "",
    isBombed: Boolean(base.isBombed),
    repairDueUtc: toLocalDateTimeInput(base.repairDueUtc),
    fobExpiryUtc: toLocalDateTimeInput(base.fobExpiryUtc),
    statusText: base.statusText || "",
    validity: base.validity || "",
    reason: "",
  };
}

export default function BasesClient({ initialBases, initialDetail, forceOptions, canEdit }) {
  const router = useRouter();
  const [bases, setBases] = useState(initialBases);
  const [detail, setDetail] = useState(initialDetail);
  const [selectedBaseId, setSelectedBaseId] = useState(initialDetail?.base?.baseId || initialBases[0]?.baseId || "");
  const [isEditing, setIsEditing] = useState(false);
  const [form, setForm] = useState(() => editStateFromBase(initialDetail.base));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sortMode, setSortMode] = useState("icao");

  useEffect(() => {
    if (!detail?.base || detail.base.baseId !== selectedBaseId) {
      let cancelled = false;
      async function load() {
        const response = await fetch(`/api/bases/${encodeURIComponent(selectedBaseId)}`, { cache: "no-store" });
        if (!response.ok) return;
        const next = await response.json();
        if (cancelled) return;
        setDetail(next);
        setForm(editStateFromBase(next.base));
      }
      if (selectedBaseId) void load();
      return () => {
        cancelled = true;
      };
    }
  }, [selectedBaseId, detail]);

  function selectBase(baseId) {
    setSelectedBaseId(baseId);
    setMessage("");
    setError("");
    startTransition(() => {
      router.replace(`/bases?base=${encodeURIComponent(baseId)}`);
    });
  }

  async function submitEdit(event) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");

    const payload = {
      patch: {
        currentOwnerTag: form.currentOwnerTag,
        currentOwnerCountry: form.currentOwnerCountry,
        isBombed: form.isBombed,
        repairDueUtc: toIso(form.repairDueUtc),
        fobExpiryUtc: toIso(form.fobExpiryUtc),
        statusText: form.statusText,
        validity: form.validity,
      },
      reason: form.reason,
    };

    const response = await fetch(`/api/bases/${encodeURIComponent(selectedBaseId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await response.json();
    setPending(false);

    if (!response.ok) {
      setError(body.error || "Base update failed.");
      return;
    }

    setDetail(body);
    setForm(editStateFromBase(body.base));
    setIsEditing(false);
    setMessage(body.message || "Base state updated.");
    setBases((current) => current.map((base) => {
      if (base.baseId !== body.base.baseId) return base;
      return {
        ...base,
        ...body.base,
      };
    }));
  }

  const filteredBases = [...bases]
    .filter((base) => {
      const lookup = search.trim().toLowerCase();
      if (!lookup) return true;
      return [
        base.icao,
        base.name,
        base.country,
        base.currentOwnerTag,
        base.currentOwnerForce,
      ].some((value) => String(value || "").toLowerCase().includes(lookup));
    })
    .sort((a, b) => {
      if (sortMode === "country") return String(a.country || "").localeCompare(String(b.country || "")) || String(a.icao || "").localeCompare(String(b.icao || ""));
      if (sortMode === "owner") return String(a.currentOwnerTag || "").localeCompare(String(b.currentOwnerTag || "")) || String(a.icao || "").localeCompare(String(b.icao || ""));
      if (sortMode === "status") return String(a.statusText || "").localeCompare(String(b.statusText || "")) || String(a.icao || "").localeCompare(String(b.icao || ""));
      return String(a.icao || "").localeCompare(String(b.icao || ""));
    });
  const current = detail?.base;
  if (!current) return null;

  return (
    <>
      {message ? <section className="panel"><p>{message}</p></section> : null}
      {error ? <section className="panel"><p className="form-error">{error}</p></section> : null}

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Selected Base</p>
            <h3>{current.icao} · {current.name}</h3>
          </div>
          {canEdit ? (
            <button className="button button-primary" type="button" onClick={() => setIsEditing((value) => !value)}>
              {isEditing ? "Close Editor" : "Edit"}
            </button>
          ) : null}
        </div>

        <div className="tag-row">
          <StatusChip tone={current.currentOwnerTag === "LUFT" ? "ok" : current.ownerStatus === "hostile" ? "danger" : "neutral"}>
            {current.currentOwnerTag} · {current.currentOwnerForce}
          </StatusChip>
          <StatusChip tone={current.isBombed ? "warn" : "ok"}>{current.isBombed ? "bombed" : current.statusText || "unknown"}</StatusChip>
          <StatusChip tone="neutral">{current.validity || "unknown"}</StatusChip>
        </div>

        <SummaryGrid
          items={[
            { label: "Country", value: current.country },
            { label: "Owner country", value: current.currentOwnerCountry || "unknown" },
            { label: "Repair due", value: current.repairDueUtc || "none" },
            { label: "FOB expiry", value: current.fobExpiryUtc || "none" },
            { label: "Nearest LUFT launch", value: current.nearestFriendlyLaunchBase ? `${current.nearestFriendlyLaunchBase.icao} · ${current.nearestFriendlyLaunchBase.distanceNm.toFixed(0)} nm` : "none" },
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
              <label className="field">
                <span>Owner force</span>
                <select value={form.currentOwnerTag} onChange={(event) => setForm((currentForm) => ({ ...currentForm, currentOwnerTag: event.target.value }))}>
                  {forceOptions.map((force) => (
                    <option key={force.tag} value={force.tag}>{force.tag} · {force.force}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Owner country</span>
                <input value={form.currentOwnerCountry} onChange={(event) => setForm((currentForm) => ({ ...currentForm, currentOwnerCountry: event.target.value }))} />
              </label>
              <label className="field">
                <span>Bombed</span>
                <select value={form.isBombed ? "yes" : "no"} onChange={(event) => setForm((currentForm) => ({ ...currentForm, isBombed: event.target.value === "yes" }))}>
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                </select>
              </label>
              <label className="field">
                <span>Status</span>
                <input value={form.statusText} onChange={(event) => setForm((currentForm) => ({ ...currentForm, statusText: event.target.value }))} />
              </label>
              <label className="field">
                <span>Repair due</span>
                <input type="datetime-local" value={form.repairDueUtc} onChange={(event) => setForm((currentForm) => ({ ...currentForm, repairDueUtc: event.target.value }))} />
              </label>
              <label className="field">
                <span>FOB expiry</span>
                <input type="datetime-local" value={form.fobExpiryUtc} onChange={(event) => setForm((currentForm) => ({ ...currentForm, fobExpiryUtc: event.target.value }))} />
              </label>
              <label className="field">
                <span>Validity</span>
                <input value={form.validity} onChange={(event) => setForm((currentForm) => ({ ...currentForm, validity: event.target.value }))} />
              </label>
              <label className="field">
                <span>Reason</span>
                <input value={form.reason} required onChange={(event) => setForm((currentForm) => ({ ...currentForm, reason: event.target.value }))} />
              </label>
            </div>
            <div className="card-actions">
              <button className="button button-primary" disabled={pending} type="submit">{pending ? "Saving..." : "Save Base Changes"}</button>
              <button className="button button-secondary" type="button" onClick={() => { setForm(editStateFromBase(current)); setIsEditing(false); }}>
                Cancel
              </button>
            </div>
          </form>
        ) : null}

        <div className="card-grid two-up">
          <div className="card-list">
            <h4>Nearest valid bases</h4>
            {current.nearbyBases.map((base) => (
              <article key={base.baseId} className="object-card">
                <strong>{base.icao} · {base.name}</strong>
                <p>{base.currentOwnerTag} · {base.currentOwnerForce}</p>
                <StatusChip tone="neutral">{base.distanceNm.toFixed(0)} nm</StatusChip>
              </article>
            ))}
          </div>
          <div className="card-list">
            <h4>Change trail</h4>
            {detail.combinedHistory.length ? detail.combinedHistory.slice(0, 10).map((item, index) => (
              <article key={`${item.kind}-${item.at}-${index}`} className="object-card">
                <strong>{item.title}</strong>
                <p>{item.actor || "Unknown"} · {item.at || "unknown time"}</p>
                <p className="muted">{item.summary || "No summary"}</p>
              </article>
            )) : <p className="muted">No recorded change trail for this base yet.</p>}
            <article className="object-card">
              <strong>Linked incidents</strong>
              <Link className="button-link" href={`/incidents?incident=&base=${encodeURIComponent(current.baseId)}`}>Open incidents board</Link>
            </article>
          </div>
        </div>
      </section>

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Browse Bases</p>
            <h3>Operational base directory</h3>
          </div>
        </div>
        <div className="intel-form-grid">
          <label className="field field-full"><span>Search</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="icao, base, country, force" /></label>
          <label className="field"><span>Sort</span><select value={sortMode} onChange={(event) => setSortMode(event.target.value)}><option value="icao">ICAO</option><option value="country">Country</option><option value="owner">Owner</option><option value="status">Status</option></select></label>
        </div>
        <div className="card-grid three-up">
          {filteredBases.slice(0, 180).map((base) => (
            <article key={base.baseId} className={`object-card${base.baseId === selectedBaseId ? " is-selected-card" : ""}`}>
              <div className="card-header-row">
                <strong>{base.icao}</strong>
                <StatusChip tone={base.isBombed ? "warn" : "neutral"}>{base.isBombed ? "bombed" : base.statusText || "unknown"}</StatusChip>
              </div>
              <p>{base.name}</p>
              <p className="muted">{base.country}</p>
              <div className="tag-row">
                <StatusChip tone="neutral">{base.currentOwnerTag}</StatusChip>
                <StatusChip tone="neutral">{base.validity || "unknown"}</StatusChip>
              </div>
              <div className="card-actions">
                <button className="button-link" type="button" onClick={() => selectBase(base.baseId)}>Open</button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
