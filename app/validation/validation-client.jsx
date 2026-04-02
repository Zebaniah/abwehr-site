"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { StatusChip, SummaryGrid } from "../../components/ui";

function toneForStatus(status) {
  if (status === "chat-pass-state-applied" || status === "manually-validated") return "ok";
  if (status === "chat-invalid" || status === "manually-invalidated") return "danger";
  if (status === "dependency-broken") return "orange";
  if (status === "ambiguous-target") return "warn";
  return "neutral";
}

function matchesFilter(incident, search, status) {
  if (status && incident.status !== status) return false;
  const lookup = search.trim().toLowerCase();
  if (!lookup) return true;
  return JSON.stringify(incident).toLowerCase().includes(lookup);
}

export default function ValidationClient({ validation, initialSelectedIncidentId, canReview }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const incidents = validation.incidents;
  const filtered = useMemo(() => incidents.filter((incident) => matchesFilter(incident, search, status)), [incidents, search, status]);
  const selected = filtered.find((incident) => incident.incidentId === initialSelectedIncidentId) || filtered[0] || null;

  return (
    <>
      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Validation Summary</p>
            <h3>Queue health</h3>
          </div>
        </div>
        <SummaryGrid
          items={[
            { label: "Chat invalid", value: validation.summary["chat-invalid"] || 0 },
            { label: "Review needed", value: validation.summary["chat-pass-needs-review"] || 0 },
            { label: "State applied", value: validation.summary["chat-pass-state-applied"] || 0 },
            { label: "Manual invalid", value: validation.summary["manually-invalidated"] || 0 },
            { label: "Manual valid", value: validation.summary["manually-validated"] || 0 },
            { label: "Ambiguous", value: validation.summary["ambiguous-target"] || 0 },
            { label: "Dependency broken", value: validation.summary["dependency-broken"] || 0 },
          ]}
        />
      </section>

      <section className="panel section-card">
        <div className="intel-form-grid">
          <label className="field field-full"><span>Search</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="type, force, pilot, base, source" /></label>
          <label className="field"><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All</option><option value="chat-invalid">Chat invalid</option><option value="chat-pass-needs-review">Review needed</option><option value="chat-pass-state-applied">State applied</option><option value="manually-invalidated">Manual invalid</option><option value="manually-validated">Manual valid</option><option value="ambiguous-target">Ambiguous target</option><option value="dependency-broken">Dependency broken</option></select></label>
        </div>
        <div className="card-grid two-up">
          <div className="card-list">
            <h4>Queue</h4>
            {filtered.slice(0, 120).map((incident) => (
              <article key={incident.incidentId} className={`object-card${selected?.incidentId === incident.incidentId ? " is-selected-card" : ""}`}>
                <div className="card-header-row">
                  <strong>{incident.type.replaceAll("_", " ")}</strong>
                  <StatusChip tone={toneForStatus(incident.status)}>{incident.status}</StatusChip>
                </div>
                <p>{incident.targetBaseLabel || incident.involvedPeople[0]?.callsign || "Unknown actor"}</p>
                <p className="muted">{incident.invalidReasons?.join(" · ") || incident.reviewReasons?.join(" · ") || incident.reviewSummary || incident.rawMessage || "No source text"}</p>
                <p className="muted">Target confidence: {incident.targetResolutionConfidence || "n/a"} · effects: {incident.stateEffectIds?.length || 0}</p>
                <div className="card-actions">
                  <Link className="button-link" href={`/incidents?incident=${encodeURIComponent(incident.incidentId)}`}>Review incident</Link>
                </div>
              </article>
            ))}
          </div>
          <div className="card-list">
            <h4>Expiring timers</h4>
            {validation.expiringTimers.slice(0, 16).map((row) => (
              <article key={`${row.incident.incidentId}-${row.effect.baseId}`} className="object-card">
                <strong>{row.incident.type.replaceAll("_", " ")}</strong>
                <p>{row.effect.baseId}</p>
                <p className="muted">{row.effect.repairDueUtc || row.effect.fobExpiryUtc}</p>
              </article>
            ))}
            {!validation.expiringTimers.length ? <p className="muted">No active timers are currently tracked.</p> : null}
            <article className="object-card">
              <strong>Recent outcomes</strong>
              {(validation.alerts || []).slice(0, 8).map((alert) => (
                <p key={alert.alertId} className="muted">{alert.status} · {alert.target}</p>
              ))}
              {!(validation.alerts || []).length ? <p className="muted">No recent validation alerts yet.</p> : null}
            </article>
            <article className="object-card">
              <strong>Review permissions</strong>
              <p>{canReview ? "This account can confirm, dispute, invalidate, and annotate incidents." : "This account is read-only for validation review."}</p>
            </article>
          </div>
        </div>
      </section>
    </>
  );
}
