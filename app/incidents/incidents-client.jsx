"use client";

import Link from "next/link";
import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { StatusChip, SummaryGrid } from "../../components/ui";

function editStateFromIncident(incident) {
  return {
    result: incident.result || "",
    claimedAction: incident.claimedAction || "",
    targetBaseId: incident.targetBaseId || "",
    invalidationReason: incident.invalidationReason || "",
    note: "",
    reason: "",
  };
}

export default function IncidentsClient({ incidents, initialDetail, canReview }) {
  const router = useRouter();
  const [detail, setDetail] = useState(initialDetail);
  const [selectedIncidentId, setSelectedIncidentId] = useState(initialDetail?.incident?.incidentId || incidents[0]?.incidentId || "");
  const [form, setForm] = useState(() => editStateFromIncident(initialDetail.incident));
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!detail?.incident || detail.incident.incidentId !== selectedIncidentId) {
      let cancelled = false;
      async function load() {
        const response = await fetch(`/api/incidents/${encodeURIComponent(selectedIncidentId)}`, { cache: "no-store" });
        if (!response.ok) return;
        const next = await response.json();
        if (cancelled) return;
        setDetail(next);
        setForm(editStateFromIncident(next.incident));
      }
      if (selectedIncidentId) void load();
      return () => {
        cancelled = true;
      };
    }
  }, [selectedIncidentId, detail]);

  function selectIncident(incidentId) {
    setSelectedIncidentId(incidentId);
    startTransition(() => {
      router.replace(`/incidents?incident=${encodeURIComponent(incidentId)}`);
    });
  }

  async function submitEdit(event) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");
    const response = await fetch(`/api/incidents/${encodeURIComponent(selectedIncidentId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        patch: {
          result: form.result,
          claimedAction: form.claimedAction,
          targetBaseId: form.targetBaseId,
          invalidationReason: form.invalidationReason,
          note: form.note,
        },
        reason: form.reason,
      }),
    });
    const payload = await response.json();
    setPending(false);
    if (!response.ok) {
      setError(payload.error || "Incident update failed.");
      return;
    }
    setDetail(payload);
    setForm(editStateFromIncident(payload.incident));
    setMessage(payload.message || "Incident updated.");
  }

  const filtered = incidents.filter((incident) => JSON.stringify(incident).toLowerCase().includes(search.trim().toLowerCase()));
  const current = detail?.incident;
  if (!current) return null;

  return (
    <>
      {message ? <section className="panel"><p>{message}</p></section> : null}
      {error ? <section className="panel"><p className="form-error">{error}</p></section> : null}
      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Incident Detail</p>
            <h3>{current.type.replaceAll("_", " ")} · {current.incidentId}</h3>
          </div>
        </div>

        <div className="tag-row">
          <StatusChip tone={current.result === "auto-validated" ? "ok" : current.result === "invalidated" ? "danger" : current.result === "weak-evidence" ? "warn" : "neutral"}>{current.result}</StatusChip>
          <StatusChip tone="neutral">{current.sourceType}</StatusChip>
          <StatusChip tone="neutral">{current.parserConfidence}</StatusChip>
        </div>

        <SummaryGrid
          items={[
            { label: "Claimed action", value: current.claimedAction || "unknown" },
            { label: "Target base", value: current.targetBaseLabel || current.targetBaseId || "unknown" },
            { label: "Occurred", value: current.occurredAtUtc || "unknown" },
            { label: "People", value: current.involvedPeople.length },
            { label: "Forces", value: current.involvedForceTags.join(", ") || "unknown" },
            { label: "Dependencies", value: current.dependencyIds.length },
          ]}
        />

        <div className="card-grid two-up">
          <div className="card-list">
            <h4>What was claimed</h4>
            <article className="object-card">
              <strong>Source chat</strong>
              <p>{current.rawMessage || "No source message"}</p>
            </article>
            <article className="object-card">
              <strong>People</strong>
              <p>{current.involvedPeople.map((person) => person.callsign || person.displayName).join(", ") || "No linked people"}</p>
            </article>
            <article className="object-card">
              <strong>Downstream effects</strong>
              <p>{(current.downstreamEffects || []).map((effect) => JSON.stringify(effect)).join(" | ") || "None yet"}</p>
            </article>
          </div>
          <div className="card-list">
            <h4>Rule checks run</h4>
            {(current.ruleChecks || []).map((check) => (
              <article key={check.checkId} className="object-card">
                <strong>{check.label}</strong>
                <p>{check.passed ? "pass" : "fail"}</p>
                <p className="muted">{check.detail}</p>
              </article>
            ))}
          </div>
        </div>

        <div className="card-grid two-up">
          <div className="card-list">
            <h4>Linked entities</h4>
            {detail.linkedPeople.map((person) => (
              <article key={person.personId} className="object-card">
                <strong>{person.displayName || person.currentCallsign}</strong>
                <Link className="button-link" href={`/people?person=${encodeURIComponent(person.personId)}`}>Open dossier</Link>
              </article>
            ))}
            {detail.linkedBases.map((base) => (
              <article key={base.baseId} className="object-card">
                <strong>{base.icao} · {base.name}</strong>
                <Link className="button-link" href={`/bases?base=${encodeURIComponent(base.baseId)}`}>Open base</Link>
              </article>
            ))}
          </div>
          <div className="card-list">
            <h4>Timeline</h4>
            {detail.combinedHistory.map((item, index) => (
              <article key={`${item.kind}-${item.at}-${index}`} className="object-card">
                <strong>{item.title}</strong>
                <p>{item.at || "unknown time"}</p>
                <p className="muted">{item.summary || "No summary"}</p>
              </article>
            ))}
          </div>
        </div>

        {canReview ? (
          <form className="auth-form" onSubmit={submitEdit}>
            <div className="card-grid two-up">
              <label className="field"><span>Result</span><select value={form.result} onChange={(event) => setForm((currentForm) => ({ ...currentForm, result: event.target.value }))}><option value="pending">Pending</option><option value="provisionally valid">Provisionally valid</option><option value="auto-validated">Auto-validated</option><option value="validated">Validated</option><option value="invalidated">Invalidated</option><option value="disputed">Disputed</option><option value="superseded">Superseded</option><option value="weak-evidence">Weak evidence</option><option value="dependency-broken">Dependency broken</option></select></label>
              <label className="field"><span>Claimed action</span><input value={form.claimedAction} onChange={(event) => setForm((currentForm) => ({ ...currentForm, claimedAction: event.target.value }))} /></label>
              <label className="field"><span>Target base</span><input value={form.targetBaseId} onChange={(event) => setForm((currentForm) => ({ ...currentForm, targetBaseId: event.target.value }))} /></label>
              <label className="field"><span>Invalidation reason</span><input value={form.invalidationReason} onChange={(event) => setForm((currentForm) => ({ ...currentForm, invalidationReason: event.target.value }))} /></label>
              <label className="field field-full"><span>Reviewer note</span><input value={form.note} onChange={(event) => setForm((currentForm) => ({ ...currentForm, note: event.target.value }))} /></label>
              <label className="field field-full"><span>Reason</span><input required value={form.reason} onChange={(event) => setForm((currentForm) => ({ ...currentForm, reason: event.target.value }))} /></label>
            </div>
            <div className="card-actions">
              <button className="button button-primary" disabled={pending} type="submit">{pending ? "Saving..." : "Save Review"}</button>
            </div>
          </form>
        ) : null}
      </section>

      <section className="panel section-card">
        <div className="intel-form-grid">
          <label className="field field-full"><span>Search</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="type, pilot, base, force" /></label>
        </div>
        <div className="card-grid three-up">
          {filtered.slice(0, 120).map((incident) => (
            <article key={incident.incidentId} className={`object-card${incident.incidentId === selectedIncidentId ? " is-selected-card" : ""}`}>
              <strong>{incident.type.replaceAll("_", " ")}</strong>
              <p>{incident.targetBaseLabel || incident.involvedPeople[0]?.callsign || "Unknown actor"}</p>
              <div className="tag-row">
                <StatusChip tone="neutral">{incident.result}</StatusChip>
              </div>
              <div className="card-actions">
                <button className="button button-secondary" type="button" onClick={() => selectIncident(incident.incidentId)}>Open</button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
