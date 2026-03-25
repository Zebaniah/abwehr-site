"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { StatusChip, SummaryGrid } from "../../components/ui";

function matchesFilter(incident, search, status) {
  if (status && incident.result !== status) return false;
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
            { label: "Pending", value: validation.summary.pending },
            { label: "Auto-validated", value: validation.summary.autoValidated },
            { label: "Provisionally valid", value: validation.summary.provisionallyValid },
            { label: "Weak evidence", value: validation.summary.weakEvidence },
            { label: "Disputed", value: validation.summary.disputed },
            { label: "Dependency broken", value: validation.summary.dependencyBroken },
          ]}
        />
      </section>

      <section className="panel section-card">
        <div className="intel-form-grid">
          <label className="field field-full"><span>Search</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="type, force, pilot, base, source" /></label>
          <label className="field"><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All</option><option value="pending">Pending</option><option value="auto-validated">Auto-validated</option><option value="provisionally valid">Provisionally valid</option><option value="weak-evidence">Weak evidence</option><option value="invalidated">Invalidated</option><option value="disputed">Disputed</option><option value="dependency-broken">Dependency broken</option></select></label>
        </div>
        <div className="card-grid two-up">
          <div className="card-list">
            <h4>Queue</h4>
            {filtered.slice(0, 120).map((incident) => (
              <article key={incident.incidentId} className={`object-card${selected?.incidentId === incident.incidentId ? " is-selected-card" : ""}`}>
                <div className="card-header-row">
                  <strong>{incident.type.replaceAll("_", " ")}</strong>
                  <StatusChip tone={incident.result === "auto-validated" ? "ok" : incident.result === "weak-evidence" ? "warn" : incident.result === "invalidated" ? "danger" : "neutral"}>{incident.result}</StatusChip>
                </div>
                <p>{incident.targetBaseLabel || incident.involvedPeople[0]?.callsign || "Unknown actor"}</p>
                <p className="muted">{incident.rawMessage || "No source text"}</p>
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
              <strong>Review permissions</strong>
              <p>{canReview ? "This account can confirm, dispute, invalidate, and annotate incidents." : "This account is read-only for validation review."}</p>
            </article>
          </div>
        </div>
      </section>
    </>
  );
}
