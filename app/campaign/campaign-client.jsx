"use client";

import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { StatusChip, SummaryGrid } from "../../components/ui";

function toneForStatus(status) {
  if (status === "stable" || status === "nearly secured") return "ok";
  if (status === "contested" || status === "damaged") return "warn";
  if (status === "exposed") return "danger";
  return "neutral";
}

function editStateFromCampaign(campaign) {
  return {
    forceTag: campaign.ownerTag || "",
    ownerStatus: campaign.ownerStatus || "",
    reason: "",
  };
}

export default function CampaignClient({ initialCampaigns, initialDetail, forceOptions, canEdit, basePath = "/campaign" }) {
  const router = useRouter();
  const [campaigns, setCampaigns] = useState(initialCampaigns);
  const [detail, setDetail] = useState(initialDetail);
  const [selectedCountry, setSelectedCountry] = useState(initialDetail?.campaign?.country || initialCampaigns[0]?.country || "");
  const [isEditing, setIsEditing] = useState(false);
  const [form, setForm] = useState(() => editStateFromCampaign(initialDetail.campaign));
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sortMode, setSortMode] = useState("status");

  useEffect(() => {
    if (!detail?.campaign || detail.campaign.country !== selectedCountry) {
      let cancelled = false;
      async function load() {
        const response = await fetch(`/api/territories/${encodeURIComponent(selectedCountry)}`, { cache: "no-store" });
        if (!response.ok) return;
        const next = await response.json();
        if (cancelled) return;
        setDetail(next);
        setForm(editStateFromCampaign(next.campaign));
      }
      if (selectedCountry) void load();
      return () => {
        cancelled = true;
      };
    }
  }, [selectedCountry, detail]);

  function selectCountry(country) {
    setSelectedCountry(country);
    setMessage("");
    setError("");
    startTransition(() => {
      router.replace(`${basePath}?country=${encodeURIComponent(country)}`);
    });
  }

  async function submitEdit(event) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    const response = await fetch(`/api/territories/${encodeURIComponent(selectedCountry)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patch: {
          forceTag: form.forceTag,
          ownerStatus: form.ownerStatus,
        },
        reason: form.reason,
      }),
    });
    const body = await response.json();
    setPending(false);
    if (!response.ok) {
      setError(body.error || "Territory update failed.");
      return;
    }
    setDetail(body);
    setForm(editStateFromCampaign(body.campaign));
    setCampaigns((current) => current.map((row) => (row.country === body.campaign.country ? body.campaign : row)));
    setIsEditing(false);
    setMessage(body.message || "Territory updated.");
  }

  const filteredCampaigns = [...campaigns]
    .filter((campaign) => {
      const lookup = search.trim().toLowerCase();
      if (!lookup) return true;
      return [
        campaign.country,
        campaign.ownerTag,
        campaign.ownerForce,
        campaign.status,
      ].some((value) => String(value || "").toLowerCase().includes(lookup));
    })
    .sort((a, b) => {
      if (sortMode === "country") return String(a.country || "").localeCompare(String(b.country || ""));
      if (sortMode === "bases") return Number(b.baseCount || 0) - Number(a.baseCount || 0);
      if (sortMode === "bombed") return Number(b.bombedCount || 0) - Number(a.bombedCount || 0);
      return String(a.status || "").localeCompare(String(b.status || "")) || String(a.country || "").localeCompare(String(b.country || ""));
    });
  const current = detail?.campaign;
  if (!current) return null;

  return (
    <>
      {message ? <section className="panel"><p>{message}</p></section> : null}
      {error ? <section className="panel"><p className="form-error">{error}</p></section> : null}

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Selected Territory</p>
            <h3>{current.country}</h3>
          </div>
          {canEdit ? (
            <button className="button button-primary" type="button" onClick={() => setIsEditing((value) => !value)}>
              {isEditing ? "Close Editor" : "Edit"}
            </button>
          ) : null}
        </div>
        <div className="tag-row">
          <StatusChip tone={toneForStatus(current.status)}>{current.status}</StatusChip>
          <StatusChip tone={current.ownerStatus === "friendly" ? "ok" : current.ownerStatus === "hostile" ? "danger" : "neutral"}>
            {current.ownerTag} · {current.ownerForce}
          </StatusChip>
        </div>
        <SummaryGrid
          items={[
            { label: "All bases", value: current.baseCount },
            { label: "Owner controlled", value: current.ownerControlledCount },
            { label: "Other owners", value: current.opposingControlledCount },
            { label: "Bombed", value: current.bombedCount },
            { label: "Under repair", value: current.underRepairCount },
            { label: "LUFT launch bases", value: current.luftLaunchBases.length },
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
                <select value={form.forceTag} onChange={(event) => setForm((currentForm) => ({ ...currentForm, forceTag: event.target.value }))}>
                  {forceOptions.map((force) => (
                    <option key={force.tag} value={force.tag}>{force.tag} · {force.force}</option>
                  ))}
                </select>
              </label>
              <label className="field"><span>Owner status</span><input value={form.ownerStatus} onChange={(event) => setForm((currentForm) => ({ ...currentForm, ownerStatus: event.target.value }))} /></label>
              <label className="field field-full"><span>Reason</span><input value={form.reason} required onChange={(event) => setForm((currentForm) => ({ ...currentForm, reason: event.target.value }))} /></label>
            </div>
            <div className="card-actions">
              <button className="button button-primary" disabled={pending} type="submit">{pending ? "Saving..." : "Save Territory Changes"}</button>
              <button className="button button-secondary" type="button" onClick={() => { setForm(editStateFromCampaign(current)); setIsEditing(false); }}>Cancel</button>
            </div>
          </form>
        ) : null}

        <div className="card-grid two-up">
          <div className="card-list">
            <h4>Suggested target order</h4>
            {current.targetOrder.length ? current.targetOrder.map((base) => (
              <article key={base.baseId} className="object-card">
                <strong>{base.icao} · {base.name}</strong>
                <p>{base.currentOwnerTag} · {base.currentOwnerForce}</p>
                <StatusChip tone={base.isBombed ? "warn" : "neutral"}>{base.statusText || "unknown"}</StatusChip>
              </article>
            )) : <p className="muted">No opposing bases are currently in this territory.</p>}
          </div>
          <div className="card-list">
            <h4>Change trail</h4>
            {detail.combinedHistory.length ? detail.combinedHistory.slice(0, 10).map((item, index) => (
              <article key={`${item.kind}-${item.at}-${index}`} className="object-card">
                <strong>{item.title}</strong>
                <p>{item.actor || "Unknown"} · {item.at || "unknown time"}</p>
                <p className="muted">{item.summary || "No summary"}</p>
              </article>
            )) : <p className="muted">No recorded change trail for this territory yet.</p>}
          </div>
        </div>
      </section>

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">All Territories</p>
            <h3>Campaign board</h3>
          </div>
        </div>
        <div className="intel-form-grid">
          <label className="field field-full"><span>Search</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="country, owner, status" /></label>
          <label className="field"><span>Sort</span><select value={sortMode} onChange={(event) => setSortMode(event.target.value)}><option value="status">Status</option><option value="country">Country</option><option value="bases">Base count</option><option value="bombed">Bombed count</option></select></label>
        </div>
        <div className="card-grid three-up">
          {filteredCampaigns.map((campaign) => (
            <article key={campaign.country} className={`object-card${campaign.country === selectedCountry ? " is-selected-card" : ""}`}>
              <div className="card-header-row">
                <strong>{campaign.country}</strong>
                <StatusChip tone={toneForStatus(campaign.status)}>{campaign.status}</StatusChip>
              </div>
              <p>{campaign.ownerTag} · {campaign.ownerForce}</p>
              <div className="tag-row">
                <StatusChip tone="neutral">{campaign.baseCount} bases</StatusChip>
                <StatusChip tone={campaign.bombedCount ? "warn" : "ok"}>{campaign.bombedCount} bombed</StatusChip>
              </div>
              <div className="card-actions">
                <button className="button button-secondary" type="button" onClick={() => selectCountry(campaign.country)}>Open</button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
