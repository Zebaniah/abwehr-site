"use client";

import Link from "next/link";
import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { StatusChip, SummaryGrid } from "../../components/ui";

function editStateFromPerson(person) {
  return {
    currentCallsign: person.currentCallsign || "",
    displayName: person.displayName || "",
    actualName: person.actualName || "",
    referredName: person.referredName || "",
    nickname: person.nickname || "",
    currentForceTag: person.currentForceTag || "",
    currentForceName: person.currentForceName || "",
    currentStatus: person.currentStatus || "",
    currentAircraft: person.currentAircraft || "",
    uncertaintyNotes: person.uncertaintyNotes || "",
    confidenceLabel: person.confidenceLabel || "",
    aliases: Array.isArray(person.aliases) ? person.aliases.join(", ") : "",
    discordLinks: Array.isArray(person.identity?.discordLinks) ? person.identity.discordLinks.join(", ") : "",
    discordDisplayName: person.identity?.discordDisplayName || "",
    note: "",
    reason: "",
    mergeTarget: "",
    splitCallsign: "",
  };
}

export default function PeopleClient({ initialPeople, initialDetail, canEditLinks, canEditOps, canEditCore, canMerge }) {
  const router = useRouter();
  const [people, setPeople] = useState(initialPeople);
  const [detail, setDetail] = useState(initialDetail);
  const [selectedPersonId, setSelectedPersonId] = useState(initialDetail?.person?.personId || initialPeople[0]?.personId || "");
  const [form, setForm] = useState(() => editStateFromPerson(initialDetail.person));
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [isEditing, setIsEditing] = useState(false);

  useEffect(() => {
    if (!detail?.person || detail.person.personId !== selectedPersonId) {
      let cancelled = false;
      async function load() {
        const response = await fetch(`/api/people/${encodeURIComponent(selectedPersonId)}`, { cache: "no-store" });
        if (!response.ok) return;
        const next = await response.json();
        if (cancelled) return;
        setDetail(next);
        setForm(editStateFromPerson(next.person));
      }
      if (selectedPersonId) void load();
      return () => {
        cancelled = true;
      };
    }
  }, [selectedPersonId, detail]);

  function selectPerson(personId) {
    setSelectedPersonId(personId);
    setMessage("");
    setError("");
    startTransition(() => {
      router.replace(`/people?person=${encodeURIComponent(personId)}`);
    });
  }

  async function submitPatch(body) {
    setPending(true);
    setError("");
    setMessage("");
    const response = await fetch(`/api/people/${encodeURIComponent(selectedPersonId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = await response.json();
    setPending(false);
    if (!response.ok) {
      setError(payload.error || "Dossier update failed.");
      return;
    }
    setDetail(payload);
    setForm(editStateFromPerson(payload.person));
    setPeople((current) => current.map((row) => (row.personId === payload.person.personId ? payload.person : row)));
    setSelectedPersonId(payload.person.personId);
    setMessage(payload.message || "Dossier updated.");
  }

  async function submitEdit(event) {
    event.preventDefault();
    await submitPatch({
      patch: {
        currentCallsign: form.currentCallsign,
        displayName: form.displayName,
        actualName: form.actualName,
        referredName: form.referredName,
        nickname: form.nickname,
        currentForceTag: form.currentForceTag,
        currentForceName: form.currentForceName,
        currentStatus: form.currentStatus,
        currentAircraft: form.currentAircraft,
        uncertaintyNotes: form.uncertaintyNotes,
        confidenceLabel: form.confidenceLabel,
        aliases: form.aliases,
        discordLinks: form.discordLinks,
        discordDisplayName: form.discordDisplayName,
        note: form.note,
      },
      reason: form.reason,
    });
    setIsEditing(false);
  }

  async function submitMerge() {
    await submitPatch({
      action: "merge",
      targetPersonRef: form.mergeTarget,
      reason: form.reason,
    });
  }

  async function submitSplit() {
    await submitPatch({
      action: "split",
      callsign: form.splitCallsign,
      reason: form.reason,
    });
  }

  const filteredPeople = people.filter((person) => {
    const lookup = search.trim().toLowerCase();
    if (!lookup) return true;
    return [
      person.shortName,
      person.currentCallsign,
      person.displayName,
      person.currentForceTag,
      person.currentAircraft,
      ...(person.aliases || []),
    ].some((value) => String(value || "").toLowerCase().includes(lookup));
  });
  const current = detail?.person;
  if (!current) return null;

  return (
    <>
      {message ? <section className="panel"><p>{message}</p></section> : null}
      {error ? <section className="panel"><p className="form-error">{error}</p></section> : null}

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">Selected Dossier</p>
            <h3>{current.displayName || current.currentCallsign || current.personId}</h3>
          </div>
          {(canEditLinks || canEditOps || canEditCore) ? (
            <button className="button button-primary" type="button" onClick={() => setIsEditing((value) => !value)}>
              {isEditing ? "Close Editor" : "Edit Dossier"}
            </button>
          ) : null}
        </div>

        <div className="tag-row">
          <StatusChip tone={current.currentForceTag === "LUFT" ? "ok" : "neutral"}>{current.currentForceTag || "UNKN"}</StatusChip>
          <StatusChip tone="neutral">{current.confidenceLabel || "partial"}</StatusChip>
          <StatusChip tone="neutral">{current.sightingCount || 0} sightings</StatusChip>
          <StatusChip tone="neutral">{detail.incidents.length} incidents</StatusChip>
        </div>

        <SummaryGrid
          items={[
            { label: "Current callsign", value: current.currentCallsign || "unknown" },
            { label: "Current force", value: current.currentForceName || current.currentForceTag || "unknown" },
            { label: "Status", value: current.currentStatus || "observed" },
            { label: "Aircraft", value: current.currentAircraft || "unknown" },
            { label: "Time zone", value: detail.member?.timezone || "unknown" },
            { label: "Last seen", value: current.lastSeenAtUtc || "unknown" },
            { label: "GeoFS IDs", value: current.identity?.geoFsUserIds?.length || 0 },
          ]}
        />

        <div className="card-grid two-up">
          <div className="card-list">
            <h4>Identity</h4>
            <article className="object-card">
              <strong>Canonical ID</strong>
              <p>{current.personId}</p>
              <p className="muted">{current.actualName || current.referredName || current.nickname || "No real-name layer recorded."}</p>
            </article>
            <article className="object-card">
              <strong>Time zone</strong>
              <p>{detail.member?.timezone || "No timezone recorded"}</p>
              <p className="muted">{detail.member?.displayName || "No linked roster member."}</p>
            </article>
            <article className="object-card">
              <strong>Callsign history</strong>
              <p>{(current.callsignHistory || []).map((item) => item.value).join(", ") || "none"}</p>
            </article>
            <article className="object-card">
              <strong>Force and tag history</strong>
              <p>{(current.forceHistory || []).map((item) => item.forceTag || item.value).join(", ") || "none"}</p>
              <p className="muted">{(current.tagHistory || []).map((item) => item.value).join(", ") || "no tags seen"}</p>
            </article>
          </div>
          <div className="card-list">
            <h4>Operational Picture</h4>
            <article className="object-card">
              <strong>Patterns</strong>
              <p>{(current.aircraftHistory || []).map((item) => item.value).join(", ") || "No aircraft history yet."}</p>
              <p className="muted">{current.uncertaintyNotes || "No uncertainty note recorded."}</p>
            </article>
            <article className="object-card">
              <strong>Linked bases</strong>
              <p>{detail.linkedBases.map((base) => `${base.icao} ${base.name}`).join(", ") || "No linked bases yet."}</p>
            </article>
            <article className="object-card">
              <strong>Patrol history</strong>
              <p>{detail.linkedPatrols.length ? `${detail.linkedPatrols.length} linked patrol records` : "No patrol records linked yet."}</p>
            </article>
            <article className="object-card">
              <strong>Discord</strong>
              <p>{current.identity?.discordDisplayName || "No Discord display name."}</p>
              <p className="muted">{(current.identity?.discordLinks || []).join(", ") || "No Discord links."}</p>
            </article>
            {detail.member ? (
              <article className="object-card">
                <strong>Roster link</strong>
                <p>{detail.member.displayName}</p>
                <p className="muted">{detail.member.timezone ? `UTC${detail.member.timezone.startsWith("-") ? "" : "+"}${detail.member.timezone}` : "timezone unknown"}</p>
              </article>
            ) : null}
          </div>
        </div>

        {isEditing ? (
          <form className="auth-form" onSubmit={submitEdit}>
            <div className="card-grid two-up">
              <label className="field"><span>Current callsign</span><input value={form.currentCallsign} onChange={(event) => setForm((currentForm) => ({ ...currentForm, currentCallsign: event.target.value }))} /></label>
              <label className="field"><span>Display name</span><input value={form.displayName} onChange={(event) => setForm((currentForm) => ({ ...currentForm, displayName: event.target.value }))} /></label>
              <label className="field"><span>Actual name</span><input value={form.actualName} onChange={(event) => setForm((currentForm) => ({ ...currentForm, actualName: event.target.value }))} /></label>
              <label className="field"><span>Short name</span><input value={form.referredName} onChange={(event) => setForm((currentForm) => ({ ...currentForm, referredName: event.target.value }))} /></label>
              <label className="field"><span>Nickname</span><input value={form.nickname} onChange={(event) => setForm((currentForm) => ({ ...currentForm, nickname: event.target.value }))} /></label>
              <label className="field"><span>Force tag</span><input value={form.currentForceTag} onChange={(event) => setForm((currentForm) => ({ ...currentForm, currentForceTag: event.target.value.toUpperCase() }))} /></label>
              <label className="field"><span>Force name</span><input value={form.currentForceName} onChange={(event) => setForm((currentForm) => ({ ...currentForm, currentForceName: event.target.value }))} /></label>
              <label className="field"><span>Status</span><input value={form.currentStatus} onChange={(event) => setForm((currentForm) => ({ ...currentForm, currentStatus: event.target.value }))} /></label>
              <label className="field"><span>Aircraft</span><input value={form.currentAircraft} onChange={(event) => setForm((currentForm) => ({ ...currentForm, currentAircraft: event.target.value }))} /></label>
              <label className="field"><span>Confidence</span><input value={form.confidenceLabel} onChange={(event) => setForm((currentForm) => ({ ...currentForm, confidenceLabel: event.target.value }))} /></label>
              <label className="field field-full"><span>Aliases</span><input value={form.aliases} onChange={(event) => setForm((currentForm) => ({ ...currentForm, aliases: event.target.value }))} /></label>
              <label className="field field-full"><span>Discord links</span><input value={form.discordLinks} onChange={(event) => setForm((currentForm) => ({ ...currentForm, discordLinks: event.target.value }))} /></label>
              <label className="field"><span>Discord display</span><input value={form.discordDisplayName} onChange={(event) => setForm((currentForm) => ({ ...currentForm, discordDisplayName: event.target.value }))} /></label>
              <label className="field field-full"><span>Uncertainty note</span><input value={form.uncertaintyNotes} onChange={(event) => setForm((currentForm) => ({ ...currentForm, uncertaintyNotes: event.target.value }))} /></label>
              <label className="field field-full"><span>Analyst note</span><input value={form.note} onChange={(event) => setForm((currentForm) => ({ ...currentForm, note: event.target.value }))} /></label>
              <label className="field field-full"><span>Reason</span><input required value={form.reason} onChange={(event) => setForm((currentForm) => ({ ...currentForm, reason: event.target.value }))} /></label>
            </div>
            <div className="card-actions">
              <button className="button button-primary" disabled={pending} type="submit">{pending ? "Saving..." : "Save Dossier Changes"}</button>
            </div>
          </form>
        ) : null}

        {canMerge ? (
          <div className="card-grid two-up">
            <div className="object-card">
              <strong>Merge duplicate dossier</strong>
              <input value={form.mergeTarget} onChange={(event) => setForm((currentForm) => ({ ...currentForm, mergeTarget: event.target.value }))} placeholder="target person id" />
              <div className="card-actions">
                <button className="button button-secondary" disabled={pending || !form.mergeTarget || !form.reason} type="button" onClick={submitMerge}>Merge Into Target</button>
              </div>
            </div>
            <div className="object-card">
              <strong>Split mistaken identity</strong>
              <input value={form.splitCallsign} onChange={(event) => setForm((currentForm) => ({ ...currentForm, splitCallsign: event.target.value }))} placeholder="callsign to split out" />
              <div className="card-actions">
                <button className="button button-secondary" disabled={pending || !form.splitCallsign || !form.reason} type="button" onClick={submitSplit}>Create Split Dossier</button>
              </div>
            </div>
          </div>
        ) : null}

        <div className="card-grid two-up">
          <div className="card-list">
            <h4>Incident Timeline</h4>
            {detail.incidents.slice(0, 12).map((incident) => (
              <article key={incident.incidentId} className="object-card">
                <strong>{incident.type.replaceAll("_", " ")}</strong>
                <p>{incident.status || incident.result}</p>
                <p className="muted">{incident.rawMessage || incident.targetBaseLabel || "No source message"}</p>
                <Link className="button-link" href={`/incidents?incident=${encodeURIComponent(incident.incidentId)}`}>Open incident</Link>
              </article>
            ))}
            {detail.linkedPatrols.slice(0, 6).map((patrol) => (
              <article key={patrol.patrolId} className="object-card">
                <strong>{patrol.patrolNumber || patrol.patrolId}</strong>
                <p>{patrol.effectiveDurationMinutes || patrol.durationMinutes || 0} min</p>
                <p className="muted">{patrol.route || patrol.memberNameSnapshot || "Patrol record"}</p>
                <Link className="button-link" href={`/patrols?patrol=${encodeURIComponent(patrol.patrolId)}`}>Open patrol</Link>
              </article>
            ))}
          </div>
          <div className="card-list">
            <h4>Audit Trail</h4>
            {detail.combinedHistory.slice(0, 12).map((item, index) => (
              <article key={`${item.kind}-${item.at}-${index}`} className="object-card">
                <strong>{item.title}</strong>
                <p>{item.at || "unknown time"}</p>
                <p className="muted">{item.summary || "No summary"}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="panel section-card">
        <div className="section-card-head">
          <div>
            <p className="eyebrow">People Board</p>
            <h3>Dossier directory</h3>
          </div>
        </div>
        <div className="intel-form-grid">
          <label className="field field-full"><span>Search</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="callsign, alias, force, aircraft" /></label>
        </div>
        <div className="card-grid three-up">
          {filteredPeople.slice(0, 150).map((person) => (
            <article key={person.personId} className={`object-card${person.personId === selectedPersonId ? " is-selected-card" : ""}`}>
              <strong>{person.shortName || person.displayName || person.currentCallsign || "Unknown"}</strong>
              <p>{person.currentCallsign || "No callsign"} · {person.currentForceTag || "UNKN"}</p>
              <p className="muted">{person.currentAircraft || "Unknown aircraft"}</p>
              <p className="muted">{person.member?.timezone ? `UTC${person.member.timezone.startsWith("-") ? "" : "+"}${person.member.timezone}` : "timezone unknown"}</p>
              <div className="tag-row">
                <StatusChip tone="neutral">{person.incidentCount} incidents</StatusChip>
                <StatusChip tone="neutral">{person.sightingCount || 0} sightings</StatusChip>
              </div>
              <div className="card-actions">
                <button className="button button-secondary" type="button" onClick={() => selectPerson(person.personId)}>Open</button>
              </div>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
