import crypto from "node:crypto";
import { appendSiteAudit } from "./audit-log.js";
import { ensurePersonRecord, linkIncidentToPeople } from "./people-store.js";
import { appendJsonl, readJson, readJsonl, writeJson } from "./repo-store.js";

const INCIDENT_STORE_PATH = "data/intel/incidents.json";
const INGEST_STATE_PATH = "data/intel/validation-state.json";
const INCIDENT_EVENT_PATH = "data/intel/incident-events.jsonl";

function nowIso() {
  return new Date().toISOString();
}

function normalizeLookup(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeText(value) {
  const text = String(value ?? "").trim();
  return text || "";
}

function normalizeTag(value) {
  return String(value || "").trim().toUpperCase();
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function sortNewest(a, b, field = "occurredAtUtc") {
  return String(b?.[field] || "").localeCompare(String(a?.[field] || ""));
}

function distanceNm(aLat, aLon, bLat, bLon) {
  if (![aLat, aLon, bLat, bLon].every(Number.isFinite)) return null;
  const toRad = (value) => (value * Math.PI) / 180;
  const rKm = 6371;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const q =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(q), Math.sqrt(1 - q));
  return (rKm * c) * 0.539957;
}

function makeIncidentStore() {
  return {
    schemaVersion: 1,
    updatedAtUtc: nowIso(),
    incidents: [],
  };
}

function readIncidentStore() {
  const store = readJson(INCIDENT_STORE_PATH, null);
  if (!store || typeof store !== "object") return makeIncidentStore();
  return {
    schemaVersion: Number(store.schemaVersion || 1),
    updatedAtUtc: store.updatedAtUtc || nowIso(),
    incidents: Array.isArray(store.incidents) ? store.incidents : [],
  };
}

function writeIncidentStore(store) {
  writeJson(INCIDENT_STORE_PATH, {
    ...store,
    updatedAtUtc: nowIso(),
  });
}

function readIngestState() {
  return readJson(INGEST_STATE_PATH, null);
}

function writeIngestState(value) {
  writeJson(INGEST_STATE_PATH, value);
}

function readRules() {
  const rules = readJson("data/operations/rules.json", {});
  return {
    runwayRepairMinutes: Number(rules.runwayRepairMinutes || 10),
    intersectingRunwayRepairMinutes: Number(rules.intersectingRunwayRepairMinutes || 15),
    baseBombDurationHours: Number(rules.baseBombDurationHours || 168),
    capturedFobDurationHours: Number(rules.capturedFobDurationHours || 168),
  };
}

function normalizeMessage(message) {
  return String(message || "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSourceRef(row, lineNumber) {
  return {
    kind: "chat",
    path: "data/monitoring/chat.jsonl",
    lineNumber,
    ts: row.ts || null,
    userId: normalizeText(row.userId),
    acid: normalizeText(row.acid),
    callsign: normalizeText(row.callsign),
    message: normalizeText(row.message),
  };
}

function getBases() {
  return readJson("data/operations/base-state.json", []);
}

function getTerritories() {
  return readJson("data/operations/territory-state.json", {});
}

function resolveForce(forceTag) {
  const registry = readJson("data/operations/force-registry.json", []);
  const tag = normalizeTag(forceTag);
  return registry.find((row) => normalizeTag(row.tag) === tag) || null;
}

function findBaseByMessage(message, row) {
  const text = normalizeMessage(message).toLowerCase();
  const bases = getBases();

  const byName = bases.find((base) => {
    const fields = [
      base.baseId,
      base.icao,
      base.name,
      `${base.icao} ${base.name}`,
    ].map((value) => normalizeText(value).toLowerCase());
    return fields.some((value) => value && text.includes(value));
  });
  if (byName) return byName;

  const rowLat = Number(row.lat);
  const rowLon = Number(row.lon);
  if (!Number.isFinite(rowLat) || !Number.isFinite(rowLon)) return null;
  return bases
    .map((base) => ({
      ...base,
      distanceNm: distanceNm(rowLat, rowLon, Number(base.lat), Number(base.lon)),
    }))
    .filter((base) => Number.isFinite(base.distanceNm))
    .sort((a, b) => a.distanceNm - b.distanceNm)[0] || null;
}

function buildInvolvedPerson(row, targetBase) {
  const callsign = normalizeText(row.callsign);
  const tags = Array.from(callsign.toUpperCase().matchAll(/\[([A-Z0-9-]{1,16})\]/g)).map((match) => match[1]);
  const forceTag = tags[0] || "";
  const force = resolveForce(forceTag);
  const person = ensurePersonRecord({
    callsign,
    displayName: callsign,
    userId: row.userId,
    acid: row.acid,
    aircraft: row.aircraft,
    forceTag,
    forceName: force?.force || "",
    observedAtUtc: row.ts,
    lat: row.lat,
    lon: row.lon,
    message: row.message,
    baseId: targetBase?.baseId || "",
    sourceRef: {
      type: "chat",
      ts: row.ts,
      userId: row.userId,
      message: row.message,
    },
  });
  return {
    personId: person.personId,
    memberId: person.memberId || "",
    callsign,
    displayName: person.displayName,
    forceTag: person.currentForceTag || forceTag,
    forceName: person.currentForceName || force?.force || "",
    aircraft: normalizeText(row.aircraft),
    userId: normalizeText(row.userId),
    acid: normalizeText(row.acid),
  };
}

function findRecentChatEvidence(rows, index, row, matcher, minutes = 30) {
  const windowStart = new Date(row.ts || 0).getTime() - minutes * 60000;
  return rows
    .slice(Math.max(0, index - 80), index)
    .filter((candidate) => normalizeText(candidate.userId) === normalizeText(row.userId))
    .filter((candidate) => new Date(candidate.ts || 0).getTime() >= windowStart)
    .filter((candidate) => matcher(normalizeMessage(candidate.message).toLowerCase()));
}

function resultRank(result) {
  switch (result) {
    case "auto-validated":
      return 6;
    case "validated":
      return 5;
    case "provisionally valid":
      return 4;
    case "pending":
      return 3;
    case "weak-evidence":
      return 2;
    case "disputed-risk":
      return 1;
    default:
      return 0;
  }
}

function evaluateCandidate(candidate, rows, index) {
  const rules = readRules();
  const checks = [];
  let result = "pending";
  const previous = readIncidentStore().incidents;

  if (candidate.type === "bombing") {
    const recentTakeoff = findRecentChatEvidence(rows, index, rows[index], (text) => text.includes("taking off") || text.includes("takeoff"), 45);
    checks.push({
      checkId: "target_base_identified",
      label: "Target base identified",
      passed: Boolean(candidate.targetBaseId),
      detail: candidate.targetBaseId ? `Target ${candidate.targetBaseId}` : "No clear target in message.",
    });
    checks.push({
      checkId: "takeoff_proof",
      label: "Takeoff proof in recent chat",
      passed: recentTakeoff.length > 0,
      detail: recentTakeoff.length ? `${recentTakeoff.length} recent takeoff proof messages.` : "No takeoff proof found in the recent chat window.",
    });
    checks.push({
      checkId: "evidence_package",
      label: "Evidence package present",
      passed: recentTakeoff.length > 0 || candidate.targetBaseId,
      detail: recentTakeoff.length > 0 || candidate.targetBaseId ? "Chat contains enough initial support for provisional handling." : "Only a bombing claim is present.",
    });
    if (candidate.targetBaseId && recentTakeoff.length > 0) result = "auto-validated";
    else if (candidate.targetBaseId) result = "provisionally valid";
    else result = "weak-evidence";
    candidate.downstreamEffects = [
      candidate.targetBaseId ? {
        type: "base_bomb_window",
        baseId: candidate.targetBaseId,
        repairDueUtc: new Date(new Date(candidate.occurredAtUtc).getTime() + rules.baseBombDurationHours * 3600000).toISOString(),
      } : null,
    ].filter(Boolean);
  }

  if (candidate.type === "base_capture") {
    const cargoHint = /\b(cargo|c130|c-130|c17|c-17|c27|c-27|transport)\b/i.test(candidate.rawMessage);
    checks.push({
      checkId: "target_base_identified",
      label: "Target base identified",
      passed: Boolean(candidate.targetBaseId),
      detail: candidate.targetBaseId ? `Target ${candidate.targetBaseId}` : "No target base resolved.",
    });
    checks.push({
      checkId: "cargo_aircraft_hint",
      label: "Cargo aircraft hint",
      passed: cargoHint,
      detail: cargoHint ? "Capture message references cargo-capable behavior." : "No cargo-aircraft cue in this message.",
    });
    result = candidate.targetBaseId && cargoHint ? "auto-validated" : candidate.targetBaseId ? "provisionally valid" : "weak-evidence";
    candidate.downstreamEffects = [
      candidate.targetBaseId ? {
        type: "captured_base_window",
        baseId: candidate.targetBaseId,
        fobExpiryUtc: new Date(new Date(candidate.occurredAtUtc).getTime() + rules.capturedFobDurationHours * 3600000).toISOString(),
      } : null,
    ].filter(Boolean);
  }

  if (candidate.type === "base_repair") {
    const startEvidence = findRecentChatEvidence(rows, index, rows[index], (text) => text.includes("repair start") || text.includes("repairing"), 30);
    checks.push({
      checkId: "target_base_identified",
      label: "Target base identified",
      passed: Boolean(candidate.targetBaseId),
      detail: candidate.targetBaseId ? `Target ${candidate.targetBaseId}` : "No repaired base resolved.",
    });
    checks.push({
      checkId: "repair_flow",
      label: "Repair flow evidence",
      passed: startEvidence.length > 0,
      detail: startEvidence.length ? "Repair flow start evidence found." : "No earlier repair-start message found.",
    });
    result = candidate.targetBaseId && startEvidence.length > 0 ? "auto-validated" : candidate.targetBaseId ? "provisionally valid" : "weak-evidence";
  }

  if (candidate.type === "aircraft_repair" || candidate.type === "rearm" || candidate.type === "sar" || candidate.type === "pilot_capture") {
    checks.push({
      checkId: "actor_identified",
      label: "Actor identified",
      passed: candidate.involvedPeople.length > 0,
      detail: candidate.involvedPeople.length ? "Actor dossier linked." : "No actor dossier could be linked.",
    });
    result = candidate.involvedPeople.length > 0 ? "provisionally valid" : "weak-evidence";
  }

  if (candidate.type === "damage_state") {
    const priorDamage = previous
      .filter((incident) => incident.type === "damage_state")
      .filter((incident) => incident.involvedPeople.some((person) => person.personId === candidate.involvedPeople[0]?.personId))
      .sort((a, b) => sortNewest(a, b));
    const hitLikeCount = priorDamage.filter((incident) => normalizeLookup(incident.claimedAction).includes("hit")).length;
    const disabled = hitLikeCount >= 1 && normalizeLookup(candidate.claimedAction) === "hit";
    const destroyed = hitLikeCount >= 2 && normalizeLookup(candidate.claimedAction) === "hit";
    checks.push({
      checkId: "actor_identified",
      label: "Actor identified",
      passed: candidate.involvedPeople.length > 0,
      detail: candidate.involvedPeople.length ? "Actor dossier linked." : "No actor dossier could be linked.",
    });
    checks.push({
      checkId: "chronology",
      label: "Chronology continuity",
      passed: candidate.involvedPeople.length > 0,
      detail: disabled ? "This hit would imply disabled state." : destroyed ? "This hit would imply destroyed state." : "No chronology conflict detected.",
    });
    if (destroyed) candidate.claimedAction = "destroyed";
    else if (disabled) candidate.claimedAction = "disabled";
    result = candidate.involvedPeople.length > 0 ? "provisionally valid" : "weak-evidence";
  }

  candidate.ruleChecks = checks;
  candidate.result = result;
  candidate.status = result;
  candidate.validationScore = resultRank(result);
  return candidate;
}

function makeIncident(candidate) {
  return {
    incidentId: `inc_${crypto.randomBytes(6).toString("hex")}`,
    createdAtUtc: nowIso(),
    updatedAtUtc: nowIso(),
    ...candidate,
    auditTrail: [
      {
        ts: nowIso(),
        action: "incident_created",
        actorUsername: "system",
        reason: "Auto-detected from new chat",
      },
    ],
  };
}

function findDuplicateIncident(incidents, candidate) {
  return incidents.find((incident) => {
    if (incident.type !== candidate.type) return false;
    if (normalizeLookup(incident.targetBaseId) !== normalizeLookup(candidate.targetBaseId)) return false;
    if (normalizeLookup(incident.rawMessage) !== normalizeLookup(candidate.rawMessage)) return false;
    const personA = incident.involvedPeople[0]?.personId || incident.involvedPeople[0]?.callsign || "";
    const personB = candidate.involvedPeople[0]?.personId || candidate.involvedPeople[0]?.callsign || "";
    return normalizeLookup(personA) === normalizeLookup(personB);
  }) || null;
}

function deriveForceBundle(targetBase, involvedPeople) {
  const involvedForceTags = Array.from(new Set(involvedPeople.map((person) => normalizeTag(person.forceTag)).filter(Boolean)));
  const involvedForceNames = Array.from(new Set(involvedPeople.map((person) => normalizeText(person.forceName)).filter(Boolean)));
  if (targetBase?.currentOwnerTag) involvedForceTags.push(normalizeTag(targetBase.currentOwnerTag));
  if (targetBase?.currentOwnerForce) involvedForceNames.push(normalizeText(targetBase.currentOwnerForce));
  return {
    involvedForceTags: Array.from(new Set(involvedForceTags.filter(Boolean))),
    involvedForceNames: Array.from(new Set(involvedForceNames.filter(Boolean))),
  };
}

function parseChatRow(row, rows, index, lineNumber) {
  const message = normalizeMessage(row.message);
  if (!message) return [];
  if (/LUFT bot acknowledged/i.test(message)) return [];
  const lower = message.toLowerCase();
  const targetBase = findBaseByMessage(message, row);
  const involvedPeople = [buildInvolvedPerson(row, targetBase)];
  const forceBundle = deriveForceBundle(targetBase, involvedPeople);
  const shared = {
    occurredAtUtc: row.ts || nowIso(),
    type: "",
    timestamps: {
      occurredAtUtc: row.ts || nowIso(),
    },
    involvedPeople,
    involvedForceTags: forceBundle.involvedForceTags,
    involvedForceNames: forceBundle.involvedForceNames,
    involvedBaseIds: targetBase?.baseId ? [targetBase.baseId] : [],
    involvedTerritories: targetBase?.country ? [targetBase.country] : [],
    targetBaseId: targetBase?.baseId || "",
    targetBaseLabel: targetBase ? `${targetBase.icao} · ${targetBase.name}` : "",
    rawSourceRefs: [buildSourceRef(row, lineNumber)],
    evidenceRefs: [buildSourceRef(row, lineNumber)],
    parserConfidence: targetBase ? "medium" : "low",
    sourceType: "chat_auto",
    rawMessage: message,
    parsingNotes: [],
    reviewerNotes: [],
    invalidationReason: "",
    reviewer: null,
    claimedAction: "",
    dependencyIds: [],
    downstreamEffects: [],
  };

  const candidates = [];
  if (/\b(bomb(ed|ing)?|runway destroyed|destroyed runway)\b/.test(lower)) {
    candidates.push({ ...shared, type: "bombing", claimedAction: "bombing" });
  }
  if (/\b(captur(ed|ing)?|secured field|we took|base ours|capped)\b/.test(lower)) {
    candidates.push({ ...shared, type: "base_capture", claimedAction: "capture" });
  }
  if (/\b(repair complete|runway repaired|base repaired)\b/.test(lower)) {
    candidates.push({ ...shared, type: "base_repair", claimedAction: "repair complete" });
  } else if (/\b(repairing my aircraft|repairing aircraft|aircraft repaired|self repair)\b/.test(lower)) {
    candidates.push({ ...shared, type: "aircraft_repair", claimedAction: "aircraft repair" });
  } else if (/\b(repairing|repair start)\b/.test(lower)) {
    candidates.push({ ...shared, type: "base_repair", claimedAction: "repair start" });
  }
  if (/\b(rearm(ed|ing)?)\b/.test(lower)) {
    candidates.push({ ...shared, type: "rearm", claimedAction: "rearm" });
  }
  if (/\b(search and rescue|sar|rescued|picking up pilot|pilot rescued)\b/.test(lower)) {
    candidates.push({ ...shared, type: "sar", claimedAction: "rescue" });
  }
  if (/\b(pilot captured|captured pilot|arrested|capture him)\b/.test(lower)) {
    candidates.push({ ...shared, type: "pilot_capture", claimedAction: "pilot captured" });
  }
  if (/\b(hit|disabled|destroyed|shot down|downed|ejected|x down)\b/.test(lower)) {
    let claimedAction = "hit";
    if (/\bdisabled\b/.test(lower)) claimedAction = "disabled";
    if (/\b(destroyed|shot down|downed|x down)\b/.test(lower)) claimedAction = "destroyed";
    if (/\bejected\b/.test(lower)) claimedAction = "ejected";
    if (/\brescued\b/.test(lower)) claimedAction = "rescued";
    candidates.push({ ...shared, type: "damage_state", claimedAction });
  }
  return candidates.map((candidate) => evaluateCandidate(candidate, rows, index));
}

function appendIncidentEvent(entry) {
  appendJsonl(INCIDENT_EVENT_PATH, {
    eventId: `incevt_${crypto.randomBytes(6).toString("hex")}`,
    ts: nowIso(),
    ...entry,
  });
}

function applyIncidentEffects(incident, actorUsername = "system") {
  const baseRows = readJson("data/operations/base-state.json", []);
  if (!incident.targetBaseId) return null;
  const index = baseRows.findIndex((row) => normalizeLookup(row.baseId) === normalizeLookup(incident.targetBaseId));
  if (index < 0) return null;
  const previous = { ...baseRows[index] };
  const next = { ...baseRows[index] };
  if (incident.type === "bombing" && ["auto-validated", "validated"].includes(incident.result)) {
    if (!next.isBombed) {
      next.isBombed = true;
      next.statusText = "bombed";
      next.bombedAtUtc = incident.occurredAtUtc;
      next.repairDueUtc = incident.downstreamEffects[0]?.repairDueUtc || null;
    }
  }
  if (incident.type === "base_repair" && ["auto-validated", "validated"].includes(incident.result)) {
    next.isBombed = false;
    next.statusText = "operational";
    next.bombedAtUtc = null;
    next.repairDueUtc = null;
  }
  if (incident.type === "base_capture" && ["auto-validated", "validated"].includes(incident.result)) {
    const actorForceTag = incident.involvedForceTags[0] || next.currentOwnerTag;
    const force = resolveForce(actorForceTag);
    next.currentOwnerTag = actorForceTag || next.currentOwnerTag;
    next.currentOwnerForce = force?.force || incident.involvedForceNames[0] || next.currentOwnerForce;
    next.ownerStatus = next.currentOwnerTag === "LUFT" ? "friendly" : "hostile";
    next.statusText = "captured";
    next.fobExpiryUtc = incident.downstreamEffects[0]?.fobExpiryUtc || next.fobExpiryUtc;
  }
  if (JSON.stringify(previous) === JSON.stringify(next)) return null;
  next.updatedAtUtc = nowIso();
  baseRows[index] = next;
  writeJson("data/operations/base-state.json", baseRows);
  appendJsonl("data/operations/events.jsonl", {
    eventId: `evt_auto_${crypto.randomBytes(6).toString("hex")}`,
    occurredAtUtc: incident.occurredAtUtc,
    recordedAtUtc: nowIso(),
    actor: {
      actorWebsiteUsername: actorUsername,
      actorMemberId: "",
    },
    scope: "base",
    subjectRefs: {
      baseId: next.baseId,
      icao: next.icao,
      country: next.country,
      force: next.currentOwnerForce,
    },
    payload: {
      incidentId: incident.incidentId,
      before: previous,
      after: next,
    },
    source: "abwehr_incident_auto",
    confidence: incident.result,
    notes: `Auto-applied incident ${incident.incidentId}`,
    visibility: "internal",
    eventType: incident.type === "bombing" ? "base_bombed" : incident.type === "base_repair" ? "base_repaired" : incident.type === "base_capture" ? "base_captured" : "base_state_updated",
  });
  appendSiteAudit({
    category: "incident_effect",
    action: "apply_incident_effects",
    actorUsername,
    actorMemberId: "",
    targetId: incident.incidentId,
    targetLabel: incident.type,
    reason: "Auto-applied validated incident effects",
    before: previous,
    after: next,
  });
  return next;
}

export function ensureValidationIngestion() {
  const rows = readJsonl("data/monitoring/chat.jsonl");
  let state = readIngestState();
  if (!state) {
    state = {
      schemaVersion: 1,
      enabledAtUtc: nowIso(),
      processedChatLineCount: rows.length,
      lastProcessedAtUtc: nowIso(),
      lastIncidentCount: readIncidentStore().incidents.length,
    };
    writeIngestState(state);
    return state;
  }

  const start = Number(state.processedChatLineCount || 0);
  if (start >= rows.length) return state;

  const store = readIncidentStore();
  const nextRows = rows.slice(start);
  nextRows.forEach((row, relativeIndex) => {
    const absoluteIndex = start + relativeIndex;
    const lineNumber = absoluteIndex + 1;
    const candidates = parseChatRow(row, rows, absoluteIndex, lineNumber);
    for (const candidate of candidates) {
      const duplicate = findDuplicateIncident(store.incidents, candidate);
      if (duplicate) continue;
      const incident = makeIncident(candidate);
      store.incidents.push(incident);
      appendIncidentEvent({
        action: "incident_created",
        incidentId: incident.incidentId,
        result: incident.result,
        sourceRef: incident.rawSourceRefs[0],
      });
      linkIncidentToPeople(incident);
      if (["auto-validated", "validated"].includes(incident.result)) {
        applyIncidentEffects(incident);
      }
    }
  });

  const incidents = store.incidents
    .map((incident) => {
      const dependencyIds = toArray(incident.dependencyIds);
      const broken = dependencyIds.some((dependencyId) => {
        const upstream = store.incidents.find((item) => item.incidentId === dependencyId);
        return upstream && ["invalidated", "dependency-broken"].includes(upstream.result);
      });
      if (!broken || ["invalidated", "superseded"].includes(incident.result)) return incident;
      return {
        ...incident,
        result: "dependency-broken",
        status: "dependency-broken",
        updatedAtUtc: nowIso(),
      };
    })
    .sort((a, b) => sortNewest(a, b));
  writeIncidentStore({ ...store, incidents });

  state = {
    ...state,
    processedChatLineCount: rows.length,
    lastProcessedAtUtc: nowIso(),
    lastIncidentCount: incidents.length,
  };
  writeIngestState(state);
  return state;
}

export function listIncidents() {
  ensureValidationIngestion();
  return readIncidentStore().incidents.sort((a, b) => sortNewest(a, b));
}

export function getIncidentByRef(incidentRef) {
  return listIncidents().find((incident) => normalizeLookup(incident.incidentId) === normalizeLookup(incidentRef)) || null;
}

export function getValidationSummary() {
  const incidents = listIncidents();
  const byStatus = incidents.reduce((acc, incident) => {
    const key = incident.result || "pending";
    acc[key] = Number(acc[key] || 0) + 1;
    return acc;
  }, {});
  return {
    incidents,
    summary: {
      total: incidents.length,
      pending: Number(byStatus.pending || 0),
      autoValidated: Number(byStatus["auto-validated"] || 0),
      provisionallyValid: Number(byStatus["provisionally valid"] || 0),
      weakEvidence: Number(byStatus["weak-evidence"] || 0),
      disputed: Number(byStatus.disputed || 0),
      invalidated: Number(byStatus.invalidated || 0),
      dependencyBroken: Number(byStatus["dependency-broken"] || 0),
    },
    expiringTimers: incidents
      .flatMap((incident) => toArray(incident.downstreamEffects).map((effect) => ({ incident, effect })))
      .filter((row) => row.effect?.repairDueUtc || row.effect?.fobExpiryUtc)
      .sort((a, b) => String(a.effect.repairDueUtc || a.effect.fobExpiryUtc || "").localeCompare(String(b.effect.repairDueUtc || b.effect.fobExpiryUtc || ""))),
  };
}

export function mutateIncident({ session, incidentRef, patch, reason }) {
  if (!normalizeText(reason)) throw new Error("Reason is required.");
  const store = readIncidentStore();
  const index = store.incidents.findIndex((incident) => normalizeLookup(incident.incidentId) === normalizeLookup(incidentRef));
  if (index < 0) throw new Error("Incident not found.");
  const previous = structuredClone(store.incidents[index]);
  const next = structuredClone(store.incidents[index]);
  if (patch.result !== undefined) {
    next.result = normalizeText(patch.result) || next.result;
    next.status = next.result;
  }
  if (patch.note !== undefined && normalizeText(patch.note)) {
    next.reviewerNotes = [
      ...toArray(next.reviewerNotes),
      {
        note: normalizeText(patch.note),
        createdAtUtc: nowIso(),
        actorUsername: session.identity.username,
      },
    ];
  }
  if (patch.invalidationReason !== undefined) next.invalidationReason = normalizeText(patch.invalidationReason);
  if (patch.claimedAction !== undefined) next.claimedAction = normalizeText(patch.claimedAction) || next.claimedAction;
  if (patch.targetBaseId !== undefined) next.targetBaseId = normalizeText(patch.targetBaseId);
  next.reviewer = {
    username: session.identity.username,
    memberId: session.member?.memberId || "",
  };
  next.auditTrail = [
    ...toArray(next.auditTrail),
    {
      ts: nowIso(),
      action: "incident_reviewed",
      actorUsername: session.identity.username,
      reason,
      patch,
    },
  ];
  next.updatedAtUtc = nowIso();
  store.incidents[index] = next;
  writeIncidentStore(store);
  appendIncidentEvent({
    action: "incident_reviewed",
    incidentId: next.incidentId,
    actorUsername: session.identity.username,
    reason,
    patch,
  });
  if (["auto-validated", "validated"].includes(next.result)) applyIncidentEffects(next, session.identity.username);
  appendSiteAudit({
    category: "incident",
    action: "update_incident",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: next.incidentId,
    targetLabel: next.type,
    reason,
    before: previous,
    after: next,
  });
  return { previous, next };
}

export function getIncidentEvents() {
  return readJsonl(INCIDENT_EVENT_PATH).reverse();
}

export function getCurrentWorldStateSummary() {
  const territories = getTerritories();
  const bases = getBases();
  const territoryRows = Object.values(territories || {});
  return {
    territories: territoryRows,
    bases,
    byForce: territoryRows.reduce((acc, row) => {
      const key = normalizeTag(row.forceTag || row.forceName || "UNKNOWN");
      if (!acc[key]) acc[key] = { forceTag: normalizeTag(row.forceTag), forceName: normalizeText(row.forceName), territories: 0, bases: 0 };
      acc[key].territories += 1;
      return acc;
    }, {}),
  };
}
