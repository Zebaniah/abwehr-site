import crypto from "node:crypto";
import { createRequire } from "node:module";
import { appendSiteAudit } from "./audit-log.js";
import { ensurePersonRecord, linkIncidentToPeople, listPeople } from "./people-store.js";
import { appendJsonl, readJson, readJsonl, writeJson } from "./repo-store.js";

const require = createRequire(import.meta.url);
const { createNotificationService } = require("../../../src/services/notification-service.js");

const INCIDENT_STORE_PATH = "data/intel/incidents.json";
const INGEST_STATE_PATH = "data/intel/validation-state.json";
const INCIDENT_EVENT_PATH = "data/intel/incident-events.jsonl";
const INCIDENT_EFFECT_STORE_PATH = "data/intel/incident-effects.json";
const INCIDENT_BASELINE_STORE_PATH = "data/intel/incident-baselines.json";
const VALIDATION_ALERT_PATH = "data/intel/validation-alerts.jsonl";
const notificationService = createNotificationService();

const STATUS = {
  chatInvalid: "chat-invalid",
  chatPassNeedsReview: "chat-pass-needs-review",
  chatPassStateApplied: "chat-pass-state-applied",
  manuallyInvalidated: "manually-invalidated",
  manuallyValidated: "manually-validated",
  dependencyBroken: "dependency-broken",
  ambiguousTarget: "ambiguous-target",
};

const VALID_REVIEW_OUTCOMES = new Set([
  STATUS.manuallyInvalidated,
  STATUS.manuallyValidated,
  STATUS.chatPassNeedsReview,
  STATUS.chatInvalid,
  STATUS.ambiguousTarget,
]);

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

function normalizeMessage(message) {
  return String(message || "").replace(/\s+/g, " ").trim();
}

function normalizeCallsignToken(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normalizeCombatCallsign(value) {
  return String(value || "")
    .replace(/\[[^\]]+\]/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function normalizeCallsignCore(value) {
  return String(value || "")
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/\([^\)]+\)/g, " ")
    .toLowerCase()
    .replace(/[0-9]/g, "")
    .replace(/[^a-z]/g, "");
}

function normalizeSimilarityText(value) {
  return normalizeLookup(value)
    .replace(/[^a-z0-9\s/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function similarityScore(left, right) {
  const a = new Set(normalizeSimilarityText(left).split(" ").filter(Boolean));
  const b = new Set(normalizeSimilarityText(right).split(" ").filter(Boolean));
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  return (2 * intersection) / (a.size + b.size);
}

function isTruthyFlag(value) {
  return ["1", "1.0", "true", "yes"].includes(normalizeLookup(value));
}

function stableActorKey(row) {
  const userId = normalizeText(row.userId || row.id);
  if (userId) return `user:${userId}`;
  const acid = normalizeText(row.acid);
  if (acid) return `acid:${acid}`;
  const callsign = normalizeText(row.callsign || row.cs);
  return callsign ? `callsign:${normalizeCallsignToken(callsign)}` : "";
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

function makeIncidentStore() {
  return {
    schemaVersion: 2,
    updatedAtUtc: nowIso(),
    incidents: [],
  };
}

function makeEffectStore() {
  return {
    schemaVersion: 2,
    updatedAtUtc: nowIso(),
    effects: [],
  };
}

function makeBaselineStore() {
  return {
    schemaVersion: 1,
    updatedAtUtc: nowIso(),
    bases: {},
  };
}

function normalizeEffectRecord(effect = {}) {
  const targetId = normalizeText(effect.targetId || effect.targetRef || effect.after?.baseId || effect.before?.baseId);
  const effectType = normalizeText(effect.effectType)
    || (normalizeLookup(effect.after?.type) === "base_bomb_window" ? "base_bombed" : "");
  return {
    ...effect,
    effectId: effect.effectId || `ieff_${crypto.randomBytes(6).toString("hex")}`,
    incidentId: normalizeText(effect.incidentId),
    effectType,
    targetId,
    targetRef: targetId,
    runway: normalizeText(effect.runway),
    forceTag: normalizeTag(effect.forceTag),
    appliedAtUtc: effect.appliedAtUtc || nowIso(),
    reversedAtUtc: effect.reversedAtUtc || null,
    status: normalizeLookup(effect.status) === "reversed" ? "unwound" : (normalizeLookup(effect.status) || "active"),
    before: effect.before ?? null,
    after: effect.after ?? null,
    dependencyRefs: toArray(effect.dependencyRefs),
    reason: normalizeText(effect.reason),
    occurredAtUtc: effect.occurredAtUtc || effect.appliedAtUtc || nowIso(),
  };
}

function normalizeLegacyStatus(status) {
  const lookup = normalizeLookup(status);
  if (
    lookup === STATUS.chatInvalid ||
    lookup === STATUS.chatPassNeedsReview ||
    lookup === STATUS.chatPassStateApplied ||
    lookup === STATUS.manuallyInvalidated ||
    lookup === STATUS.manuallyValidated ||
    lookup === STATUS.dependencyBroken ||
    lookup === STATUS.ambiguousTarget
  ) {
    return lookup;
  }
  switch (lookup) {
    case "auto-validated":
    case "validated":
      return STATUS.chatPassStateApplied;
    case "provisionally valid":
    case "pending":
      return STATUS.chatPassNeedsReview;
    case "invalidated":
      return STATUS.manuallyInvalidated;
    default:
      return STATUS.chatPassNeedsReview;
  }
}

function defaultIncidentShape(value = {}) {
  const chatDecision = value.chatDecision || normalizeLegacyStatus(value.status || value.result);
  const reviewerDecision = value.reviewerDecision
    || (normalizeLookup(value.result) === "validated" ? STATUS.manuallyValidated : normalizeLookup(value.result) === "invalidated" ? STATUS.manuallyInvalidated : "");
  const status = value.status || reviewerDecision || chatDecision;
  const normalizedStatus = normalizeLegacyStatus(status);
  const auditTrail = toArray(value.auditTrail);
  if (normalizedStatus !== status && status) {
    auditTrail.push({
      ts: nowIso(),
      action: "status_normalized",
      actorUsername: "system",
      reason: `Unsupported legacy status "${status}" mapped to ${normalizedStatus}.`,
    });
  }
  return {
    schemaVersion: Number(value.schemaVersion || 2),
    incidentId: value.incidentId || `inc_${crypto.randomBytes(6).toString("hex")}`,
    createdAtUtc: value.createdAtUtc || nowIso(),
    updatedAtUtc: value.updatedAtUtc || value.createdAtUtc || nowIso(),
    occurredAtUtc: value.occurredAtUtc || value.createdAtUtc || nowIso(),
    type: value.type || "claim",
    timestamps: value.timestamps || { occurredAtUtc: value.occurredAtUtc || value.createdAtUtc || nowIso() },
    sourceType: value.sourceType || "chat_auto",
    rawMessage: value.rawMessage || "",
    rawSourceRefs: toArray(value.rawSourceRefs),
    evidenceRefs: toArray(value.evidenceRefs),
    involvedPeople: toArray(value.involvedPeople),
    involvedForceTags: toArray(value.involvedForceTags),
    involvedForceNames: toArray(value.involvedForceNames),
    involvedBaseIds: toArray(value.involvedBaseIds),
    involvedTerritories: toArray(value.involvedTerritories),
    targetBaseId: value.targetBaseId || "",
    targetBaseLabel: value.targetBaseLabel || "",
    claimedAction: value.claimedAction || "",
    result: normalizedStatus,
    parserConfidence: value.parserConfidence || "",
    parsingNotes: toArray(value.parsingNotes),
    ruleChecks: toArray(value.ruleChecks),
    status: normalizedStatus,
    chatDecision: normalizeLegacyStatus(chatDecision),
    reviewerDecision,
    reviewSummary: value.reviewSummary || "",
    stateApplied: Boolean(value.stateApplied),
    stateAppliedAtUtc: value.stateAppliedAtUtc || null,
    stateEffectIds: toArray(value.stateEffectIds),
    actorResolution: value.actorResolution || null,
    targetResolution: value.targetResolution || null,
    targetResolutionConfidence: value.targetResolutionConfidence || "low",
    targetResolutionCandidates: toArray(value.targetResolutionCandidates),
    sequenceKey: value.sequenceKey || "",
    parentIncidentIds: toArray(value.parentIncidentIds),
    dependentIncidentIds: toArray(value.dependentIncidentIds),
    invalidReasons: toArray(value.invalidReasons),
    reviewReasons: toArray(value.reviewReasons),
    reviewerNotes: toArray(value.reviewerNotes),
    reviewer: value.reviewer || null,
    rawTargetText: value.rawTargetText || "",
    resolvedTargetRef: value.resolvedTargetRef || "",
    resolvedTargetType: value.resolvedTargetType || "",
    resolvedRunway: value.resolvedRunway || "",
    dedupeKey: value.dedupeKey || "",
    notificationEventIds: toArray(value.notificationEventIds),
    damageLedgerCount: Number(value.damageLedgerCount || 0),
    damageLedgerState: value.damageLedgerState || "",
    reviewSuggestion: value.reviewSuggestion || null,
    invalidationReason: value.invalidationReason || "",
    downstreamEffects: toArray(value.downstreamEffects),
    dependencyIds: toArray(value.dependencyIds),
    auditTrail,
  };
}

function readIncidentStore() {
  const store = readJson(INCIDENT_STORE_PATH, null);
  if (!store || typeof store !== "object") return makeIncidentStore();
  return {
    schemaVersion: 2,
    updatedAtUtc: store.updatedAtUtc || nowIso(),
    incidents: toArray(store.incidents).map((incident) => defaultIncidentShape(incident)),
  };
}

function writeIncidentStore(store) {
  writeJson(INCIDENT_STORE_PATH, {
    schemaVersion: 2,
    updatedAtUtc: nowIso(),
    incidents: toArray(store.incidents).map((incident) => defaultIncidentShape(incident)),
  });
}

function readEffectStore() {
  const store = readJson(INCIDENT_EFFECT_STORE_PATH, null);
  if (!store || typeof store !== "object") return makeEffectStore();
  return {
    schemaVersion: 2,
    updatedAtUtc: store.updatedAtUtc || nowIso(),
    effects: toArray(store.effects).map((effect) => normalizeEffectRecord(effect)),
  };
}

function writeEffectStore(store) {
  writeJson(INCIDENT_EFFECT_STORE_PATH, {
    schemaVersion: 2,
    updatedAtUtc: nowIso(),
    effects: toArray(store.effects).map((effect) => normalizeEffectRecord(effect)),
  });
}

function readBaselineStore() {
  const store = readJson(INCIDENT_BASELINE_STORE_PATH, null);
  if (!store || typeof store !== "object") return makeBaselineStore();
  return {
    schemaVersion: 1,
    updatedAtUtc: store.updatedAtUtc || nowIso(),
    bases: store.bases && typeof store.bases === "object" ? store.bases : {},
  };
}

function writeBaselineStore(store) {
  writeJson(INCIDENT_BASELINE_STORE_PATH, {
    schemaVersion: 1,
    updatedAtUtc: nowIso(),
    bases: store.bases && typeof store.bases === "object" ? store.bases : {},
  });
}

function readIngestState() {
  return readJson(INGEST_STATE_PATH, null);
}

function writeIngestState(value) {
  writeJson(INGEST_STATE_PATH, value);
}

function getBases() {
  return readJson("data/operations/base-state.json", []);
}

function writeBases(rows) {
  writeJson("data/operations/base-state.json", rows);
}

function getTerritories() {
  return readJson("data/operations/territory-state.json", {});
}

function getForceRegistry() {
  return readJson("data/operations/force-registry.json", []);
}

function resolveForceByTag(forceTag) {
  const tag = normalizeTag(forceTag);
  return getForceRegistry().find((row) => normalizeTag(row.tag) === tag || toArray(row.aliases).some((alias) => normalizeTag(alias) === tag)) || null;
}

function buildSourceRef(row, lineNumber) {
  return {
    kind: "chat",
    path: "data/monitoring/chat.jsonl",
    lineNumber,
    ts: row.ts || null,
    userId: normalizeText(row.userId || row.id),
    acid: normalizeText(row.acid),
    callsign: normalizeText(row.callsign || row.cs),
    message: normalizeText(row.message),
  };
}

function listValidationAlerts() {
  return readJsonl(VALIDATION_ALERT_PATH).reverse();
}

function appendValidationAlert(entry) {
  const payload = {
    alertId: `valalert_${crypto.randomBytes(6).toString("hex")}`,
    ts: nowIso(),
    ...entry,
  };
  appendJsonl(VALIDATION_ALERT_PATH, payload);
  return payload;
}

function appendIncidentEvent(entry) {
  const payload = {
    eventId: `incevt_${crypto.randomBytes(6).toString("hex")}`,
    ts: nowIso(),
    ...entry,
  };
  appendJsonl(INCIDENT_EVENT_PATH, payload);
  return payload;
}

function actorIdentityRank(actorKey) {
  if (String(actorKey || "").startsWith("user:")) return 3;
  if (String(actorKey || "").startsWith("acid:")) return 2;
  if (String(actorKey || "").startsWith("callsign:")) return 1;
  return 0;
}

function parseTagsFromCallsign(callsign) {
  const tags = [];
  for (const match of String(callsign || "").toUpperCase().matchAll(/\[([A-Z0-9-]{1,16})\]/g)) tags.push(match[1]);
  return Array.from(new Set(tags));
}

function resolveActor(row) {
  const actorKey = stableActorKey(row);
  const people = listPeople();
  const callsign = normalizeText(row.callsign || row.cs);
  const userId = normalizeText(row.userId || row.id);
  const acid = normalizeText(row.acid);
  const linkedPerson = people.find((person) => {
    return toArray(person.identity?.geoFsUserIds).some((item) => normalizeLookup(item) === normalizeLookup(userId))
      || toArray(person.identity?.acidIds).some((item) => normalizeLookup(item) === normalizeLookup(acid))
      || normalizeLookup(person.currentCallsign) === normalizeLookup(callsign)
      || toArray(person.callsignHistory).some((item) => normalizeLookup(item?.value) === normalizeLookup(callsign))
      || normalizeLookup(person.memberId) === normalizeLookup(row.memberId);
  }) || null;
  const fallbackTag = parseTagsFromCallsign(callsign).find(Boolean) || "";
  const forceTag = normalizeTag(linkedPerson?.currentForceTag || linkedPerson?.lastSeenForceTag || fallbackTag);
  const force = resolveForceByTag(forceTag);

  const person = ensurePersonRecord({
    personId: linkedPerson?.personId,
    memberId: linkedPerson?.memberId || "",
    callsign,
    displayName: linkedPerson?.displayName || callsign,
    userId,
    acid,
    aircraft: row.aircraft,
    forceTag,
    forceName: linkedPerson?.currentForceName || linkedPerson?.lastSeenForceName || force?.force || "",
    observedAtUtc: row.ts || nowIso(),
    sourceRef: {
      type: "validation_actor",
      ts: row.ts || nowIso(),
    },
  });

  return {
    actorKey,
    strength: actorIdentityRank(actorKey),
    userId,
    acid,
    callsign,
    personId: person.personId,
    memberId: person.memberId || "",
    displayName: person.displayName || callsign,
    forceTag: normalizeTag(person.currentForceTag || forceTag),
    forceName: person.currentForceName || force?.force || "",
    aircraft: normalizeText(row.aircraft),
  };
}

function buildInvolvedPerson(actor) {
  return {
    personId: actor.personId,
    memberId: actor.memberId,
    callsign: actor.callsign,
    displayName: actor.displayName,
    forceTag: actor.forceTag,
    forceName: actor.forceName,
    aircraft: actor.aircraft,
    userId: actor.userId,
    acid: actor.acid,
  };
}

function getPreferredLiveState() {
  const activeState = readJson("data/monitoring/active-state.json", {});
  if (activeState && typeof activeState === "object" && Object.keys(activeState).length) {
    return activeState;
  }
  return readJson("data/monitoring/global-map-state.json", {});
}

function extractLivePlayers(state) {
  return Object.entries(state || {})
    .filter(([key, value]) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      if (["updatedAtUtc", "lastSuccessfulPollUtc", "userCount", "consecutiveFailures", "status"].includes(key)) return false;
      return true;
    })
    .map(([, value]) => value);
}

function getLiveStateFreshness() {
  const state = getPreferredLiveState();
  const players = extractLivePlayers(state);
  const snapshotUpdatedAt = normalizeText(state?.updatedAtUtc || state?.lastSuccessfulPollUtc);
  if (snapshotUpdatedAt) {
    const ageMs = Date.now() - new Date(snapshotUpdatedAt).getTime();
    return {
      players,
      isFresh: Number.isFinite(ageMs) && ageMs <= 60000,
      updatedAtUtc: snapshotUpdatedAt,
    };
  }
  const latestPlayerUpdate = players
    .map((row) => normalizeText(row.updatedAtUtc || row.lastSeenUtc))
    .filter(Boolean)
    .sort()
    .at(-1) || "";
  const latestAgeMs = latestPlayerUpdate ? Date.now() - new Date(latestPlayerUpdate).getTime() : Number.POSITIVE_INFINITY;
  return {
    players,
    isFresh: Number.isFinite(latestAgeMs) && latestAgeMs <= 60000,
    updatedAtUtc: latestPlayerUpdate || null,
  };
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
  return rKm * 0.539957 * (2 * Math.atan2(Math.sqrt(q), Math.sqrt(1 - q)));
}

function buildLiveTargetIndex() {
  const { players } = getLiveStateFreshness();
  return players
    .filter((row) => row && typeof row === "object")
    .map((row) => {
      const callsign = normalizeText(row.callsign || row.cs);
      const userId = normalizeText(row.userId || row.id);
      const acid = normalizeText(row.acid);
      return {
        actorKey: stableActorKey(row),
        userId,
        acid,
        callsign,
        normalizedCallsign: normalizeCombatCallsign(callsign),
        lat: Number(row.lat ?? row.co?.[0]),
        lon: Number(row.lon ?? row.co?.[1]),
      };
    })
    .filter((row) => row.callsign);
}

function matchPeopleByCallsignToken(token) {
  const cleaned = normalizeCombatCallsign(token);
  const core = normalizeCallsignCore(token);
  if (!cleaned && !core) return [];
  const people = listPeople();
  const seen = new Set();
  const candidates = [];
  for (const person of people) {
    if (!person || person.mergedIntoPersonId) continue;
    const currentCallsign = normalizeText(person.currentCallsign);
    const currentNormalized = normalizeCombatCallsign(currentCallsign);
    const currentCore = normalizeCallsignCore(currentCallsign);
    const history = toArray(person.callsignHistory).map((entry) => normalizeText(entry?.value));
    const historyNormalized = history.map((value) => normalizeCombatCallsign(value));
    const historyCores = history.map((value) => normalizeCallsignCore(value));
    const exact = [currentNormalized, ...historyNormalized].some((value) => value && value === cleaned);
    const partial = !exact && core && [currentCore, ...historyCores].some((value) => {
      return value && (value.startsWith(core) || core.startsWith(value) || value.includes(core));
    });
    if (!exact && !partial) continue;
    if (seen.has(person.personId)) continue;
    seen.add(person.personId);
    candidates.push({
      personId: person.personId,
      displayName: person.displayName || person.currentCallsign || "Unknown",
      callsign: person.currentCallsign || history[0] || "",
      forceTag: person.currentForceTag || person.lastSeenForceTag || "",
      exact,
      partial,
    });
  }
  return candidates;
}

function extractIcao(message, bases) {
  const tokens = String(message || "").toUpperCase().match(/\b[A-Z]{4}\b/g) || [];
  const match = tokens.find((token) => bases.some((base) => normalizeTag(base.icao || base.baseId) === normalizeTag(token)));
  return match || "";
}

function extractRunway(message) {
  const match = String(message || "").match(/\b(?:rwy|runway)\s+([0-3]?\d(?:\/[0-3]?\d)?)/i);
  return match ? normalizeText(match[1]) : "";
}

function extractForceTag(message) {
  const registry = getForceRegistry();
  const upper = String(message || "").toUpperCase();
  const byTag = registry.find((row) => upper.includes(normalizeTag(row.tag)));
  if (byTag) return normalizeTag(byTag.tag);
  const bracketTag = parseTagsFromCallsign(message).find(Boolean) || "";
  return normalizeTag(bracketTag);
}

function findBaseByIcao(icao, bases) {
  return bases.find((base) => normalizeTag(base.icao || base.baseId) === normalizeTag(icao)) || null;
}

function isPluralClaim(message) {
  const text = normalizeLookup(message);
  if (!text) return false;
  return /\b(all|everything|bases|runways|territories)\b/.test(text);
}

function messageIncludesAny(message, patterns) {
  const text = normalizeLookup(message);
  return patterns.some((pattern) => pattern.test(text));
}

function makeCheck(checkId, label, passed, detail) {
  return { checkId, label, passed: Boolean(passed), detail };
}

function makeDecision(status, details = {}) {
  return {
    status,
    ...details,
  };
}

function createIncidentEffectDescriptor({ incident, effectType, targetId, runway = "", forceTag = "", before = null, after = null, dependencyRefs = [], reason = "" }) {
  return {
    effectType,
    targetId: normalizeText(targetId),
    targetRef: normalizeText(targetId),
    runway: normalizeText(runway),
    forceTag: normalizeTag(forceTag),
    before,
    after,
    dependencyRefs: toArray(dependencyRefs),
    reason: normalizeText(reason) || incident.status || incident.chatDecision || "validator",
    occurredAtUtc: incident.occurredAtUtc,
  };
}

function getBaseSnapshot(base) {
  if (!base) return null;
  return {
    baseId: base.baseId,
    icao: base.icao,
    currentOwnerTag: base.currentOwnerTag || "",
    currentOwnerForce: base.currentOwnerForce || "",
    ownerStatus: base.ownerStatus || "",
    isBombed: Boolean(base.isBombed),
    bombedAtUtc: base.bombedAtUtc || null,
    repairDueUtc: base.repairDueUtc || null,
    fobExpiryUtc: base.fobExpiryUtc || null,
    statusText: base.statusText || "",
  };
}

function isEffectExpired(effect) {
  const legacyWindowEffect = normalizeLookup(effect.after?.type) === "base_bomb_window";
  if (!legacyWindowEffect) return false;
  const repairDueUtc = normalizeText(effect.after?.repairDueUtc || effect.repairDueUtc);
  const fobExpiryUtc = normalizeText(effect.after?.fobExpiryUtc || effect.fobExpiryUtc);
  const expiry = repairDueUtc || fobExpiryUtc;
  if (!expiry) return false;
  const expiryMs = new Date(expiry).getTime();
  return Number.isFinite(expiryMs) && expiryMs <= Date.now();
}

function resolveManualStatus(value) {
  const lookup = normalizeLookup(value);
  if (lookup === normalizeLookup(STATUS.manuallyInvalidated)) return STATUS.manuallyInvalidated;
  if (lookup === normalizeLookup(STATUS.manuallyValidated)) return STATUS.manuallyValidated;
  if (lookup === normalizeLookup(STATUS.chatPassNeedsReview)) return STATUS.chatPassNeedsReview;
  if (lookup === normalizeLookup(STATUS.chatInvalid)) return STATUS.chatInvalid;
  if (lookup === normalizeLookup(STATUS.ambiguousTarget)) return STATUS.ambiguousTarget;
  if (lookup === "validated") return STATUS.manuallyValidated;
  if (lookup === "invalidated") return STATUS.manuallyInvalidated;
  return "";
}

function buildRecentTargetContinuity(actorKey, incidents) {
  return incidents
    .filter((incident) => incident.actorResolution?.actorKey === actorKey)
    .filter((incident) => incident.resolvedTargetRef)
    .sort((a, b) => sortNewest(a, b))
    .slice(0, 5);
}

function resolveTargetFromToken({ token, actor, currentRow, incidents, contextRows }) {
  const cleanedToken = normalizeCombatCallsign(token);
  const coreToken = normalizeCallsignCore(token);
  if (!cleanedToken && !coreToken) {
    return {
      resolvedTargetRef: "",
      resolvedTargetType: "person",
      confidence: "low",
      candidates: [],
      reasoning: "No target token could be extracted from chat.",
      ambiguous: true,
    };
  }

  const peopleExact = matchPeopleByCallsignToken(token).filter((candidate) => candidate.exact);
  if (peopleExact.length === 1) {
    return {
      resolvedTargetRef: peopleExact[0].personId,
      resolvedTargetType: "person",
      confidence: "high",
      candidates: peopleExact,
      reasoning: "Exact current or known callsign match against people dossiers.",
      ambiguous: false,
    };
  }

  const peoplePartial = matchPeopleByCallsignToken(token);
  if (peoplePartial.length === 1) {
    return {
      resolvedTargetRef: peoplePartial[0].personId,
      resolvedTargetType: "person",
      confidence: "medium",
      candidates: peoplePartial,
      reasoning: "Unique normalized shortened callsign match against people dossiers.",
      ambiguous: false,
    };
  }

  const liveTargets = buildLiveTargetIndex().filter((target) => target.actorKey !== actor.actorKey);
  const liveExact = liveTargets.filter((target) => target.normalizedCallsign === cleanedToken);
  if (!peoplePartial.length && liveExact.length === 1) {
    return {
      resolvedTargetRef: liveExact[0].actorKey,
      resolvedTargetType: "person",
      confidence: "high",
      candidates: liveExact,
      reasoning: "Exact live callsign match against current active-state players.",
      ambiguous: false,
    };
  }
  const livePartial = liveTargets.filter((target) => {
    const current = target.normalizedCallsign;
    const currentCore = normalizeCallsignCore(target.callsign);
    return current === cleanedToken
      || (coreToken && currentCore && (currentCore.startsWith(coreToken) || coreToken.startsWith(currentCore) || currentCore.includes(coreToken)));
  });
  if (!peoplePartial.length && livePartial.length === 1) {
    return {
      resolvedTargetRef: livePartial[0].actorKey,
      resolvedTargetType: "person",
      confidence: "medium",
      candidates: livePartial,
      reasoning: "Unique shortened live callsign match against current active-state players.",
      ambiguous: false,
    };
  }

  const continuityWindowStart = new Date(currentRow.ts || nowIso()).getTime() - 120000;
  const continuity = incidents
    .filter((incident) => incident.actorResolution?.actorKey === actor.actorKey)
    .filter((incident) => new Date(incident.occurredAtUtc || 0).getTime() >= continuityWindowStart)
    .filter((incident) => incident.resolvedTargetRef)
    .sort((a, b) => sortNewest(a, b))
    .find(Boolean);
  if (continuity && peoplePartial.some((candidate) => candidate.personId === continuity.resolvedTargetRef)) {
    return {
      resolvedTargetRef: continuity.resolvedTargetRef,
      resolvedTargetType: continuity.resolvedTargetType || "person",
      confidence: "medium",
      candidates: peoplePartial,
      reasoning: "Recent attacker target continuity matched the active combat thread.",
      ambiguous: false,
    };
  }
  if (continuity && liveTargets.some((candidate) => candidate.actorKey === continuity.resolvedTargetRef)) {
    return {
      resolvedTargetRef: continuity.resolvedTargetRef,
      resolvedTargetType: continuity.resolvedTargetType || "person",
      confidence: "medium",
      candidates: liveTargets.filter((candidate) => candidate.actorKey === continuity.resolvedTargetRef),
      reasoning: "Recent attacker target continuity matched the same live target within 120 seconds.",
      ambiguous: false,
    };
  }

  const nearbyChatCandidates = new Map();
  const currentTsMs = new Date(currentRow.ts || 0).getTime();
  for (const row of contextRows) {
    const rowTsMs = new Date(row?.ts || 0).getTime();
    if (!Number.isFinite(rowTsMs) || Math.abs(rowTsMs - currentTsMs) > 30000) continue;
    const rowCallsign = normalizeText(row.callsign || row.cs);
    if (!rowCallsign) continue;
    const normalized = normalizeCombatCallsign(rowCallsign);
    const core = normalizeCallsignCore(rowCallsign);
    if (normalized === cleanedToken || (coreToken && (core.startsWith(coreToken) || coreToken.startsWith(core) || core.includes(coreToken)))) {
      const matches = matchPeopleByCallsignToken(rowCallsign);
      for (const match of matches) nearbyChatCandidates.set(match.personId, match);
    }
  }
  if (nearbyChatCandidates.size === 1) {
    const match = Array.from(nearbyChatCandidates.values())[0];
    return {
      resolvedTargetRef: match.personId,
      resolvedTargetType: "person",
      confidence: "medium",
      candidates: Array.from(nearbyChatCandidates.values()),
      reasoning: "Nearby chat activity in the same time window narrowed the target to one dossier.",
      ambiguous: false,
    };
  }

  const { players, isFresh } = getLiveStateFreshness();
  const proximityCandidates = peoplePartial.length ? peoplePartial : livePartial;
  if (isFresh && proximityCandidates.length > 1) {
    const livePlayers = players.map((row) => ({
      personMatches: matchPeopleByCallsignToken(normalizeText(row.callsign || row.cs)),
      lat: Number(row.lat ?? row.co?.[0]),
      lon: Number(row.lon ?? row.co?.[1]),
      callsign: normalizeText(row.callsign || row.cs),
      actorKey: stableActorKey(row),
    }));
    const proximity = livePlayers
      .filter((row) => {
        if (peoplePartial.length) {
          return row.personMatches.some((match) => peoplePartial.some((candidate) => candidate.personId === match.personId));
        }
        return livePartial.some((candidate) => candidate.actorKey === row.actorKey);
      })
      .map((row) => ({
        personId: peoplePartial.length
          ? row.personMatches.find((match) => peoplePartial.some((candidate) => candidate.personId === match.personId))?.personId
          : row.actorKey,
        callsign: row.callsign,
        distanceNm: distanceNm(Number(currentRow.lat), Number(currentRow.lon), row.lat, row.lon),
      }))
      .filter((row) => row.personId && Number.isFinite(row.distanceNm))
      .sort((a, b) => a.distanceNm - b.distanceNm);
    if (proximity.length === 1 || (proximity.length > 1 && proximity[0].distanceNm + 5 < proximity[1].distanceNm)) {
      const selected = proximity[0];
      return {
        resolvedTargetRef: selected.personId,
        resolvedTargetType: "person",
        confidence: "low",
        candidates: proximityCandidates,
        reasoning: "Fresh live location proximity broke the remaining target tie.",
        ambiguous: false,
      };
    }
  }

  return {
    resolvedTargetRef: "",
    resolvedTargetType: "person",
    confidence: "low",
    candidates: peoplePartial.length ? peoplePartial : (livePartial.length ? livePartial : Array.from(nearbyChatCandidates.values())),
    reasoning: "Multiple equally plausible target candidates remained after dossier, continuity, nearby chat, and proximity checks.",
    ambiguous: true,
  };
}

function findPriorEvent(rows, index, actorKey, matcher, minutes = 30) {
  const currentTs = new Date(rows[index]?.ts || 0).getTime();
  const startTs = currentTs - minutes * 60000;
  for (let pointer = index - 1; pointer >= 0; pointer -= 1) {
    const row = rows[pointer];
    const rowTs = new Date(row?.ts || 0).getTime();
    if (Number.isFinite(startTs) && rowTs < startTs) break;
    if (stableActorKey(row) !== actorKey) continue;
    if (matcher(normalizeLookup(row.message))) {
      return { row, index: pointer };
    }
  }
  return null;
}

function extractExplicitBombTarget(message, bases) {
  const icao = extractIcao(message, bases);
  const runway = extractRunway(message);
  if (!icao || !runway) return null;
  const base = findBaseByIcao(icao, bases);
  if (!base) return null;
  return { icao, runway, base };
}

function extractCombatTargetToken(message) {
  const patterns = [
    /\b(?:lock(?:ed)?(?: on)?|fox ?\d?|fire|away|guns(?: on)?|hit|disabled|destroyed|downed|shot down|ejected)\s+([A-Za-z0-9_\-[\].()]+)\b/i,
    /\btarget\s+([A-Za-z0-9_\-[\].()]+)\b/i,
  ];
  for (const pattern of patterns) {
    const match = String(message || "").match(pattern);
    if (match) return normalizeText(match[1]);
  }
  return "";
}

function createBaseIncidentBase({ row, lineNumber, actor, type, message, base, runway, forceTag = "" }) {
  const force = resolveForceByTag(forceTag || actor.forceTag);
  return defaultIncidentShape({
    createdAtUtc: nowIso(),
    occurredAtUtc: row.ts || nowIso(),
    type,
    sourceType: "chat_auto",
    rawMessage: message,
    rawSourceRefs: [buildSourceRef(row, lineNumber)],
    evidenceRefs: [buildSourceRef(row, lineNumber)],
    involvedPeople: [buildInvolvedPerson(actor)],
    involvedForceTags: Array.from(new Set([normalizeTag(forceTag || actor.forceTag)].filter(Boolean))),
    involvedForceNames: Array.from(new Set([force?.force || actor.forceName].filter(Boolean))),
    involvedBaseIds: base?.baseId ? [base.baseId] : [],
    involvedTerritories: base?.country ? [base.country] : [],
    targetBaseId: base?.baseId || "",
    targetBaseLabel: base ? `${base.icao} · ${base.name}` : "",
    claimedAction: type,
    actorResolution: actor,
    rawTargetText: base?.icao || "",
    resolvedTargetRef: base?.baseId || "",
    resolvedTargetType: base ? "base" : "",
    resolvedRunway: runway || "",
    targetResolution: base ? { kind: "base", ref: base.baseId, runway } : null,
    targetResolutionConfidence: base ? "explicit" : "low",
    parserConfidence: base ? "explicit" : "low",
    sequenceKey: `${type}:${actor.actorKey}:${base?.baseId || "unknown"}:${runway || ""}`,
  });
}

function evaluateBombing(row, rows, index, lineNumber, incidents) {
  const message = normalizeMessage(row.message);
  if (!/\b(good hits?|runway hit|bombed)\b/i.test(message)) return null;
  const bases = getBases();
  const actor = resolveActor(row);
  const declaration = findPriorEvent(
    rows,
    index,
    actor.actorKey,
    (text) => /\b(bomb(?:ing)?|target(?:ing)?|run ?in)\b/.test(text) && Boolean(extractExplicitBombTarget(text, bases)),
    20,
  );
  const away = findPriorEvent(
    rows,
    index,
    actor.actorKey,
    (text) => /\b(bombs? away|pickle|released)\b/.test(text) && Boolean(extractExplicitBombTarget(text, bases)),
    20,
  );
  const explicitCurrent = extractExplicitBombTarget(message, bases);
  const explicitDeclaration = declaration ? extractExplicitBombTarget(declaration.row.message, bases) : null;
  const explicitAway = away ? extractExplicitBombTarget(away.row.message, bases) : null;
  const base = explicitCurrent?.base || null;
  const runway = explicitCurrent?.runway || "";
  const invalidReasons = [];
  const checks = [];
  checks.push(makeCheck("single_target", "Single specific target", !isPluralClaim(message), isPluralClaim(message) ? "Plural/vague bombing claim." : "Single-target claim."));
  if (isPluralClaim(message)) invalidReasons.push("vague-plural-claim");
  checks.push(makeCheck("icao_required", "Explicit ICAO", Boolean(base), base ? `Target ${base.icao}` : "No explicit ICAO found."));
  if (!base) invalidReasons.push("missing-icao");
  checks.push(makeCheck("runway_required", "Explicit runway", Boolean(runway), runway ? `Runway ${runway}` : "Runway number missing."));
  if (!runway) invalidReasons.push("missing-runway");
  const hasDeclaration = Boolean(declaration);
  const hasAway = Boolean(away);
  const targetConsistent = Boolean(
    base
      && runway
      && (!explicitDeclaration || (normalizeTag(explicitDeclaration.base.icao) === normalizeTag(base.icao) && normalizeLookup(explicitDeclaration.runway) === normalizeLookup(runway)))
      && (!explicitAway || (normalizeTag(explicitAway.base.icao) === normalizeTag(base.icao) && normalizeLookup(explicitAway.runway) === normalizeLookup(runway))),
  );
  const hasHit = /\b(good hits?|runway hit|bombed)\b/i.test(message);
  checks.push(makeCheck("declaration_required", "Bomb target declaration exists", hasDeclaration, hasDeclaration ? "Prior bombing declaration located." : "No prior bombing declaration with ICAO and runway found."));
  checks.push(makeCheck("bombs_away_required", "Bombs away exists", hasAway, hasAway ? "Prior bombs-away message located." : "No bombs-away message with ICAO and runway found."));
  checks.push(makeCheck("same_target_sequence", "Same ICAO and runway across sequence", targetConsistent, targetConsistent ? `${base?.icao || "unknown"} RWY ${runway || "unknown"}` : "Declaration/away target did not stay coherent."));
  checks.push(makeCheck("good_hits_required", "Good hits message", hasHit, hasHit ? "Current message claims good hits." : "Bombing only applies from a good-hits style resolution message."));
  if (!hasDeclaration) invalidReasons.push("missing-declaration");
  if (!hasAway) invalidReasons.push("missing-release");
  if (!targetConsistent) invalidReasons.push("target-mismatch");
  if (!hasHit) invalidReasons.push("missing-hit");
  checks.push(makeCheck("stable_actor", "Stable actor identity", actor.strength >= 1, actor.strength >= 1 ? actor.actorKey : "Actor identity too weak."));

  const incident = createBaseIncidentBase({ row, lineNumber, actor, type: "bombing", message, base, runway });
  incident.ruleChecks = checks;
  incident.invalidReasons = invalidReasons;
  incident.reviewReasons = actor.strength >= 1 ? [] : ["actor-unresolved"];
  incident.reviewSuggestion = !base && Number.isFinite(Number(row.lat)) && Number.isFinite(Number(row.lon))
    ? {
        type: "nearby-bases",
        candidates: bases
          .map((candidate) => ({
            baseId: candidate.baseId,
            icao: candidate.icao,
            name: candidate.name,
            distanceNm: distanceNm(Number(row.lat), Number(row.lon), Number(candidate.lat), Number(candidate.lon)),
          }))
          .filter((candidate) => Number.isFinite(candidate.distanceNm))
          .sort((a, b) => a.distanceNm - b.distanceNm)
          .slice(0, 3),
      }
    : null;
  if (invalidReasons.length) incident.chatDecision = STATUS.chatInvalid;
  else if (actor.strength < 1) incident.chatDecision = STATUS.chatPassNeedsReview;
  else incident.chatDecision = STATUS.chatPassStateApplied;
  incident.status = incident.chatDecision;
  incident.reviewSummary = invalidReasons.length
    ? invalidReasons.join(" ")
    : actor.strength < 1
      ? "actor-unresolved"
      : "ICAO + runway confirmed, bombing sequence structurally valid.";
  incident.parentIncidentIds = [];
  incident.dedupeKey = `bombing:${actor.actorKey}:${incident.targetBaseId}:${runway}:${normalizeLookup(message).replace(/\s+/g, " ")}`;
  if (incident.chatDecision === STATUS.chatPassStateApplied && base) {
    const repairDueUtc = new Date(new Date(incident.occurredAtUtc).getTime() + readRules().baseBombDurationHours * 3600000).toISOString();
    incident.downstreamEffects = [
      createIncidentEffectDescriptor({
        incident,
        effectType: "base_bombed",
        targetId: incident.targetBaseId,
        runway,
        before: getBaseSnapshot(base),
        after: {
          ...getBaseSnapshot(base),
          isBombed: true,
          bombedAtUtc: incident.occurredAtUtc,
          repairDueUtc,
          statusText: "bombed",
        },
        reason: "ICAO + runway confirmed",
      }),
    ];
  } else {
    incident.downstreamEffects = [];
  }
  return incident;
}

function evaluateBaseRepair(row, rows, index, lineNumber, incidents) {
  const message = normalizeMessage(row.message);
  if (!/\brepair/i.test(message)) return null;
  if (!/\b(repair complete|runway repaired|base repaired)\b/i.test(message)) return null;
  const bases = getBases();
  const icao = extractIcao(message, bases);
  const base = findBaseByIcao(icao, bases);
  const actor = resolveActor(row);
  const start = findPriorEvent(rows, index, actor.actorKey, (text) => /\b(repair start|repairing)\b/.test(text) && Boolean(extractIcao(text.toUpperCase(), bases)), 30);
  const startIcao = start ? extractIcao(start.row.message, bases) : "";
  const elapsedSeconds = start ? Math.round((new Date(row.ts || 0).getTime() - new Date(start.row.ts || 0).getTime()) / 1000) : 0;
  const parentBomb = incidents
    .filter((incident) => incident.type === "bombing" && incident.targetBaseId && base && normalizeLookup(incident.targetBaseId) === normalizeLookup(base.baseId))
    .filter((incident) => [STATUS.chatPassStateApplied, STATUS.manuallyValidated].includes(incident.status))
    .sort((a, b) => sortNewest(a, b))
    .find(Boolean) || null;
  const currentBaseState = base || null;
  const hasPriorBombedState = Boolean(currentBaseState?.isBombed || parentBomb);
  const invalidReasons = [];
  const reviewReasons = [];
  const checks = [
    makeCheck("icao_required", "Explicit ICAO", Boolean(base), base ? `Target ${base.icao}` : "No explicit ICAO found."),
    makeCheck("repair_start", "Repair start exists", Boolean(start), start ? "Repair start located." : "No repair start message found."),
    makeCheck("same_icao", "Same ICAO across repair flow", Boolean(start && base && normalizeTag(startIcao) === normalizeTag(base.icao)), start ? `${startIcao || "unknown"} -> ${base?.icao || "unknown"}` : "No start ICAO to compare."),
    makeCheck("timing_gate", "At least 60 seconds", elapsedSeconds >= 60, `${elapsedSeconds || 0}s elapsed.`),
    makeCheck("prior_bomb_state", "Prior bombed state exists", hasPriorBombedState, hasPriorBombedState ? currentBaseState.baseId : "Base is not currently bombed."),
  ];
  if (!base) invalidReasons.push("missing-icao");
  if (!start) invalidReasons.push("missing-repair-start");
  if (start && base && normalizeTag(startIcao) !== normalizeTag(base.icao)) invalidReasons.push("target-mismatch");
  if (start && elapsedSeconds < 60) invalidReasons.push("timing-violation");
  if (!hasPriorBombedState) reviewReasons.push("no-prior-bombed-state");

  const incident = createBaseIncidentBase({ row, lineNumber, actor, type: "base_repair", message, base, runway: "" });
  incident.ruleChecks = checks;
  incident.invalidReasons = invalidReasons;
  incident.reviewReasons = reviewReasons;
  incident.parentIncidentIds = parentBomb ? [parentBomb.incidentId] : [];
  incident.sequenceKey = `base_repair:${actor.actorKey}:${incident.targetBaseId}`;
  incident.dedupeKey = `base_repair:${actor.actorKey}:${incident.targetBaseId}:${Math.floor(new Date(incident.occurredAtUtc).getTime() / 60000)}`;
  if (invalidReasons.length) incident.chatDecision = STATUS.chatInvalid;
  else if (!hasPriorBombedState || actor.strength < 1) incident.chatDecision = STATUS.chatPassNeedsReview;
  else incident.chatDecision = STATUS.chatPassStateApplied;
  incident.status = incident.chatDecision;
  incident.reviewSummary = [...invalidReasons, ...reviewReasons].join(" ") || "Structured base repair sequence passed chat validation.";
  incident.downstreamEffects = incident.chatDecision === STATUS.chatPassStateApplied && base ? [
    createIncidentEffectDescriptor({
      incident,
      effectType: "base_repaired",
      targetId: incident.targetBaseId,
      before: getBaseSnapshot(base),
      after: {
        ...getBaseSnapshot(base),
        isBombed: false,
        bombedAtUtc: null,
        repairDueUtc: null,
        statusText: "operational",
      },
      dependencyRefs: parentBomb ? [parentBomb.incidentId] : [],
      reason: "repair complete after prior bombed state",
    }),
  ] : [];
  return incident;
}

function evaluateAircraftRepair(row, rows, index, lineNumber) {
  const message = normalizeMessage(row.message);
  if (!/\b(aircraft repaired|self repair|repair complete)\b/i.test(message)) return null;
  const actor = resolveActor(row);
  const start = findPriorEvent(rows, index, actor.actorKey, (text) => /\b(repairing aircraft|repair start|self repair start)\b/.test(text), 30);
  const elapsedSeconds = start ? Math.round((new Date(row.ts || 0).getTime() - new Date(start.row.ts || 0).getTime()) / 1000) : 0;
  const invalidReasons = [];
  const reviewReasons = [];
  if (!start) invalidReasons.push("Aircraft repair completion requires a prior repair start.");
  if (start && elapsedSeconds < 60) invalidReasons.push("Aircraft repair completion occurred before 60 seconds elapsed.");
  const incident = defaultIncidentShape({
    occurredAtUtc: row.ts || nowIso(),
    type: "aircraft_repair",
    sourceType: "chat_auto",
    rawMessage: message,
    rawSourceRefs: [buildSourceRef(row, lineNumber)],
    evidenceRefs: [buildSourceRef(row, lineNumber)],
    involvedPeople: [buildInvolvedPerson(actor)],
    involvedForceTags: Array.from(new Set([actor.forceTag].filter(Boolean))),
    involvedForceNames: Array.from(new Set([actor.forceName].filter(Boolean))),
    claimedAction: "aircraft_repair",
    actorResolution: actor,
    sequenceKey: `aircraft_repair:${actor.actorKey}`,
    dedupeKey: `aircraft_repair:${actor.actorKey}:${Math.floor(new Date(row.ts || 0).getTime() / 60000)}`,
  });
  incident.ruleChecks = [
    makeCheck("repair_start", "Repair start exists", Boolean(start), start ? "Repair start located." : "No repair start message found."),
    makeCheck("timing_gate", "At least 60 seconds", elapsedSeconds >= 60, `${elapsedSeconds || 0}s elapsed.`),
  ];
  incident.invalidReasons = invalidReasons;
  incident.reviewReasons = reviewReasons;
  incident.chatDecision = invalidReasons.length ? STATUS.chatInvalid : STATUS.chatPassNeedsReview;
  incident.status = incident.chatDecision;
  incident.reviewSummary = invalidReasons.join(" ") || "Aircraft repair structure is chat-valid but kept review-only.";
  return incident;
}

function evaluateBaseCapture(row, rows, index, lineNumber) {
  const message = normalizeMessage(row.message);
  if (!/\b(capture complete|base captured|capture finished)\b/i.test(message)) return null;
  const bases = getBases();
  const icao = extractIcao(message, bases);
  const base = findBaseByIcao(icao, bases);
  const actor = resolveActor(row);
  const forceTag = extractForceTag(message);
  const start = findPriorEvent(rows, index, actor.actorKey, (text) => /\b(capture start|capturing)\b/.test(text), 180);
  const startIcao = start ? extractIcao(start.row.message, bases) : "";
  const startForce = start ? extractForceTag(start.row.message) : "";
  const elapsedSeconds = start ? Math.round((new Date(row.ts || 0).getTime() - new Date(start.row.ts || 0).getTime()) / 1000) : 0;
  const invalidReasons = [];
  const checks = [
    makeCheck("icao_required", "Explicit ICAO", Boolean(base), base ? `Target ${base.icao}` : "No explicit ICAO found."),
    makeCheck("force_required", "Explicit force tag", Boolean(forceTag), forceTag ? `Force ${forceTag}` : "No explicit force tag found."),
    makeCheck("capture_start", "Capture start exists", Boolean(start), start ? "Capture start located." : "No capture start found."),
    makeCheck("same_icao", "Same ICAO across capture flow", Boolean(start && base && normalizeTag(startIcao) === normalizeTag(base.icao)), start ? `${startIcao || "unknown"} -> ${base?.icao || "unknown"}` : "No capture start to compare."),
    makeCheck("same_force", "Same force across capture flow", Boolean(start && forceTag && normalizeTag(startForce) === normalizeTag(forceTag)), start ? `${startForce || "unknown"} -> ${forceTag || "unknown"}` : "No capture start force to compare."),
    makeCheck("timing_gate", "At least 600 seconds", elapsedSeconds >= 600, `${elapsedSeconds || 0}s elapsed.`),
  ];
  if (!base) invalidReasons.push("missing-icao");
  if (!forceTag) invalidReasons.push("missing-force-tag");
  if (!start) invalidReasons.push("missing-capture-start");
  if (start && base && normalizeTag(startIcao) !== normalizeTag(base.icao)) invalidReasons.push("target-mismatch");
  if (start && forceTag && normalizeTag(startForce) !== normalizeTag(forceTag)) invalidReasons.push("force-mismatch");
  if (start && elapsedSeconds < 600) invalidReasons.push("timing-violation");

  const incident = createBaseIncidentBase({ row, lineNumber, actor, type: "base_capture", message, base, runway: "", forceTag });
  incident.ruleChecks = checks;
  incident.invalidReasons = invalidReasons;
  incident.sequenceKey = `base_capture:${actor.actorKey}:${incident.targetBaseId}:${forceTag}`;
  incident.dedupeKey = `base_capture:${actor.actorKey}:${incident.targetBaseId}:${forceTag}:${Math.floor(new Date(incident.occurredAtUtc).getTime() / 60000)}`;
  incident.chatDecision = invalidReasons.length ? STATUS.chatInvalid : actor.strength < 1 ? STATUS.chatPassNeedsReview : STATUS.chatPassStateApplied;
  incident.status = incident.chatDecision;
  incident.reviewSummary = invalidReasons.join(" ") || "Structured base capture sequence passed chat validation.";
  incident.downstreamEffects = incident.chatDecision === STATUS.chatPassStateApplied && base ? [
    createIncidentEffectDescriptor({
      incident,
      effectType: "base_captured",
      targetId: incident.targetBaseId,
      forceTag,
      before: getBaseSnapshot(base),
      after: {
        ...getBaseSnapshot(base),
        currentOwnerTag: forceTag,
        currentOwnerForce: resolveForceByTag(forceTag)?.force || base.currentOwnerForce || "",
        ownerStatus: forceTag === "LUFT" ? "friendly" : "hostile",
        fobExpiryUtc: new Date(new Date(incident.occurredAtUtc).getTime() + readRules().capturedFobDurationHours * 3600000).toISOString(),
        statusText: "captured",
      },
      reason: "capture sequence completed",
    }),
  ] : [];
  return incident;
}

function evaluateRearm(row, rows, index, lineNumber) {
  const message = normalizeMessage(row.message);
  if (!/\brearm/i.test(message)) return null;
  const actor = resolveActor(row);
  const complete = /\b(rearm complete|rearmed)\b/i.test(message);
  if (!complete) return null;
  const start = findPriorEvent(rows, index, actor.actorKey, (text) => /\b(rearm start|rearming)\b/.test(text), 30);
  const elapsedSeconds = start ? Math.round((new Date(row.ts || 0).getTime() - new Date(start.row.ts || 0).getTime()) / 1000) : 0;
  const incident = defaultIncidentShape({
    occurredAtUtc: row.ts || nowIso(),
    type: "rearm",
    sourceType: "chat_auto",
    rawMessage: message,
    rawSourceRefs: [buildSourceRef(row, lineNumber)],
    evidenceRefs: [buildSourceRef(row, lineNumber)],
    involvedPeople: [buildInvolvedPerson(actor)],
    involvedForceTags: Array.from(new Set([actor.forceTag].filter(Boolean))),
    involvedForceNames: Array.from(new Set([actor.forceName].filter(Boolean))),
    claimedAction: "rearm",
    actorResolution: actor,
    sequenceKey: `rearm:${actor.actorKey}`,
    dedupeKey: `rearm:${actor.actorKey}:${Math.floor(new Date(row.ts || 0).getTime() / 60000)}`,
  });
  incident.ruleChecks = [
    makeCheck("rearm_start", "Rearm start exists", Boolean(start), start ? "Rearm start located." : "No prior rearm start found."),
    makeCheck("timing_gate", "Rearm timing available", Boolean(start) && elapsedSeconds >= 5, `${elapsedSeconds || 0}s elapsed.`),
  ];
  incident.reviewReasons = ["Rearm chat is structurally weak and remains review-only unless a clear start/complete pattern is present."];
  incident.invalidReasons = start ? [] : ["No strict rearm declaration flow found."];
  incident.chatDecision = start ? STATUS.chatPassNeedsReview : STATUS.chatInvalid;
  incident.status = incident.chatDecision;
  incident.reviewSummary = incident.invalidReasons.concat(incident.reviewReasons).join(" ");
  return incident;
}

function evaluateRescue(row, rows, index, lineNumber, incidents) {
  const message = normalizeMessage(row.message);
  if (!/\b(rescue complete|rescued pilot|sar complete)\b/i.test(message)) return null;
  const actor = resolveActor(row);
  const rawTargetText = extractCombatTargetToken(message);
  const start = findPriorEvent(rows, index, actor.actorKey, (text) => /\b(rescue start|starting rescue|sar start)\b/.test(text), 60);
  const targetResolution = resolveTargetFromToken({ token: rawTargetText || extractCombatTargetToken(start?.row?.message || ""), actor, currentRow: row, incidents, contextRows: rows.slice(Math.max(0, index - 60), index + 1) });
  const rescuable = incidents.find((incident) => incident.resolvedTargetRef && incident.resolvedTargetRef === targetResolution.resolvedTargetRef && ["damage_state", "pilot_capture"].includes(incident.type)) || null;
  const invalidReasons = [];
  if (!start) invalidReasons.push("Rescue completion requires a prior rescue start.");
  if (targetResolution.ambiguous) invalidReasons.push("Rescue target remained ambiguous.");
  if (!rescuable) invalidReasons.push("Target is not currently rescuable from known incident state.");
  const incident = defaultIncidentShape({
    occurredAtUtc: row.ts || nowIso(),
    type: "sar",
    sourceType: "chat_auto",
    rawMessage: message,
    rawSourceRefs: [buildSourceRef(row, lineNumber)],
    evidenceRefs: [buildSourceRef(row, lineNumber)],
    involvedPeople: [buildInvolvedPerson(actor)],
    involvedForceTags: Array.from(new Set([actor.forceTag].filter(Boolean))),
    involvedForceNames: Array.from(new Set([actor.forceName].filter(Boolean))),
    claimedAction: "rescue",
    actorResolution: actor,
    rawTargetText,
    targetResolution,
    targetResolutionConfidence: targetResolution.confidence,
    targetResolutionCandidates: targetResolution.candidates,
    resolvedTargetRef: targetResolution.resolvedTargetRef,
    resolvedTargetType: targetResolution.resolvedTargetType,
    parentIncidentIds: rescuable ? [rescuable.incidentId] : [],
    sequenceKey: `sar:${actor.actorKey}:${targetResolution.resolvedTargetRef || normalizeCallsignToken(rawTargetText)}`,
    dedupeKey: `sar:${actor.actorKey}:${targetResolution.resolvedTargetRef || normalizeCallsignToken(rawTargetText)}:${Math.floor(new Date(row.ts || 0).getTime() / 60000)}`,
  });
  incident.ruleChecks = [
    makeCheck("rescue_start", "Rescue start exists", Boolean(start), start ? "Rescue start located." : "No rescue start found."),
    makeCheck("target_resolved", "Single target resolved", !targetResolution.ambiguous && Boolean(targetResolution.resolvedTargetRef), targetResolution.reasoning),
    makeCheck("target_rescuable", "Target rescuable", Boolean(rescuable), rescuable ? rescuable.incidentId : "No rescuable target state found."),
  ];
  incident.invalidReasons = invalidReasons;
  incident.chatDecision = targetResolution.ambiguous ? STATUS.ambiguousTarget : invalidReasons.length ? STATUS.chatInvalid : STATUS.chatPassNeedsReview;
  incident.status = incident.chatDecision;
  incident.reviewSummary = invalidReasons.join(" ") || "Rescue sequence requires manual confirmation.";
  return incident;
}

function evaluatePilotCapture(row, rows, index, lineNumber, incidents) {
  const message = normalizeMessage(row.message);
  if (!/\b(pilot captured|captured pilot|arrested)\b/i.test(message)) return null;
  const actor = resolveActor(row);
  const rawTargetText = extractCombatTargetToken(message);
  const targetResolution = resolveTargetFromToken({ token: rawTargetText, actor, currentRow: row, incidents, contextRows: rows.slice(Math.max(0, index - 60), index + 1) });
  const base = findBaseByIcao(extractIcao(message, getBases()), getBases());
  const impossible = incidents.find((incident) => incident.resolvedTargetRef === targetResolution.resolvedTargetRef && ["manually-invalidated", STATUS.manuallyInvalidated].includes(incident.status));
  const invalidReasons = [];
  if (targetResolution.ambiguous) invalidReasons.push("Pilot capture target remained ambiguous.");
  if (!targetResolution.resolvedTargetRef) invalidReasons.push("Pilot capture requires a resolved target pilot.");
  if (/\barrest\b/i.test(message) && !base) invalidReasons.push("Base arrest flows require an explicit ICAO.");
  if (impossible) invalidReasons.push("Target state makes capture impossible.");
  const incident = defaultIncidentShape({
    occurredAtUtc: row.ts || nowIso(),
    type: "pilot_capture",
    sourceType: "chat_auto",
    rawMessage: message,
    rawSourceRefs: [buildSourceRef(row, lineNumber)],
    evidenceRefs: [buildSourceRef(row, lineNumber)],
    involvedPeople: [buildInvolvedPerson(actor)],
    involvedForceTags: Array.from(new Set([actor.forceTag].filter(Boolean))),
    involvedForceNames: Array.from(new Set([actor.forceName].filter(Boolean))),
    claimedAction: "pilot_capture",
    actorResolution: actor,
    rawTargetText,
    targetResolution,
    targetResolutionConfidence: targetResolution.confidence,
    targetResolutionCandidates: targetResolution.candidates,
    resolvedTargetRef: targetResolution.resolvedTargetRef,
    resolvedTargetType: targetResolution.resolvedTargetType,
    targetBaseId: base?.baseId || "",
    targetBaseLabel: base ? `${base.icao} · ${base.name}` : "",
    dedupeKey: `pilot_capture:${actor.actorKey}:${targetResolution.resolvedTargetRef || normalizeCallsignToken(rawTargetText)}:${Math.floor(new Date(row.ts || 0).getTime() / 60000)}`,
  });
  incident.ruleChecks = [
    makeCheck("target_resolved", "Single target resolved", !targetResolution.ambiguous && Boolean(targetResolution.resolvedTargetRef), targetResolution.reasoning),
    makeCheck("base_icao_if_arrest", "ICAO for arrest flow", !/\barrest\b/i.test(message) || Boolean(base), base ? base.icao : "No explicit ICAO for arrest flow."),
    makeCheck("target_possible", "Target state allows capture", !impossible, impossible ? "Target state already invalidated." : "Target state not contradicted."),
  ];
  incident.invalidReasons = invalidReasons;
  incident.chatDecision = targetResolution.ambiguous ? STATUS.ambiguousTarget : invalidReasons.length ? STATUS.chatInvalid : STATUS.chatPassNeedsReview;
  incident.status = incident.chatDecision;
  incident.reviewSummary = invalidReasons.join(" ") || "Pilot capture requires review.";
  return incident;
}

function evaluateCombatDamage(row, rows, index, lineNumber, incidents) {
  const message = normalizeMessage(row.message);
  if (!/\b(hit|disabled|destroyed|shot down|downed|ejected)\b/i.test(message)) return null;
  const actor = resolveActor(row);
  const rawTargetText = extractCombatTargetToken(message);
  const targetResolution = resolveTargetFromToken({ token: rawTargetText, actor, currentRow: row, incidents, contextRows: rows.slice(Math.max(0, index - 80), index + 1) });
  const missileLock = findPriorEvent(rows, index, actor.actorKey, (text) => /\b(lock(?:ed)?(?: on)?)\b/.test(text), 10);
  const missileFire = findPriorEvent(rows, index, actor.actorKey, (text) => /\b(fox ?\d?|fire|away)\b/.test(text), 10);
  const gunsStart = findPriorEvent(rows, index, actor.actorKey, (text) => /\b(guns on|guns)\b/.test(text), 10);
  const parentCandidates = [
    missileFire ? { kind: "missile", ...missileFire, lock: missileLock } : null,
    gunsStart ? { kind: "guns", ...gunsStart } : null,
  ].filter(Boolean);
  const parent = parentCandidates
    .sort((left, right) => {
      const leftToken = normalizeCombatCallsign(extractCombatTargetToken(left.row.message));
      const rightToken = normalizeCombatCallsign(extractCombatTargetToken(right.row.message));
      const desired = normalizeCombatCallsign(rawTargetText);
      const leftScore = leftToken && desired && (leftToken === desired || leftToken.startsWith(desired) || desired.startsWith(leftToken)) ? 1 : 0;
      const rightScore = rightToken && desired && (rightToken === desired || rightToken.startsWith(desired) || desired.startsWith(rightToken)) ? 1 : 0;
      if (leftScore !== rightScore) return rightScore - leftScore;
      return new Date(right.row.ts || 0).getTime() - new Date(left.row.ts || 0).getTime();
    })[0] || null;
  const actionFamily = parent?.kind || "";
  const elapsedSeconds = parent ? Math.round((new Date(row.ts || 0).getTime() - new Date(parent.row.ts || 0).getTime()) / 1000) : 0;
  const invalidReasons = [];
  const reviewReasons = [];
  if (!parent) reviewReasons.push("missing-parent-attack");
  if (parent && elapsedSeconds < 5) invalidReasons.push("timing-violation");
  if (parent?.kind === "missile" && !parent.lock) invalidReasons.push("missing-lock");
  if (targetResolution.ambiguous) reviewReasons.push("ambiguous-target");
  if (targetResolution.resolvedTargetRef && parent) {
    const parentTarget = extractCombatTargetToken(parent.row.message);
    if (parentTarget && normalizeCallsignToken(parentTarget) && normalizeCallsignToken(parentTarget) !== normalizeCallsignToken(rawTargetText || parentTarget)) {
      invalidReasons.push("target-mismatch");
    }
  }
  const claimedAction = /\b(destroyed|shot down|downed)\b/i.test(message)
    ? "destroyed"
    : /\bdisabled\b/i.test(message)
      ? "disabled"
      : /\bejected\b/i.test(message)
        ? "ejected"
        : "hit";
  const incident = defaultIncidentShape({
    occurredAtUtc: row.ts || nowIso(),
    type: "damage_state",
    sourceType: "chat_auto",
    rawMessage: message,
    rawSourceRefs: [buildSourceRef(row, lineNumber)],
    evidenceRefs: [buildSourceRef(row, lineNumber)],
    involvedPeople: [buildInvolvedPerson(actor)],
    involvedForceTags: Array.from(new Set([actor.forceTag].filter(Boolean))),
    involvedForceNames: Array.from(new Set([actor.forceName].filter(Boolean))),
    claimedAction,
    actorResolution: actor,
    rawTargetText,
    targetResolution,
    targetResolutionConfidence: targetResolution.confidence,
    targetResolutionCandidates: targetResolution.candidates,
    resolvedTargetRef: targetResolution.resolvedTargetRef,
    resolvedTargetType: targetResolution.resolvedTargetType,
    sequenceKey: `${actionFamily || "combat"}:${actor.actorKey}:${targetResolution.resolvedTargetRef || normalizeCallsignToken(rawTargetText)}`,
    dedupeKey: `damage_state:${actor.actorKey}:${targetResolution.resolvedTargetRef || normalizeCallsignToken(rawTargetText)}:${normalizeDedupeMessage(message)}:${Math.floor(new Date(row.ts || 0).getTime() / 10000)}`,
  });
  incident.ruleChecks = [
    makeCheck("attack_parent", "Prior attack sequence exists", Boolean(parent), parent ? "Prior attack declaration found." : "No valid parent attack sequence found."),
    makeCheck("missile_lock", "Missile lock exists", parent?.kind !== "missile" || Boolean(parent.lock), parent?.kind === "missile" ? (parent.lock ? "Prior lock found." : "No lock found.") : "Not a missile thread."),
    makeCheck("timing_gate", "At least 5 seconds", elapsedSeconds >= 5, `${elapsedSeconds || 0}s elapsed.`),
    makeCheck("target_resolved", "Single target resolved", !targetResolution.ambiguous && Boolean(targetResolution.resolvedTargetRef), targetResolution.reasoning),
  ];
  incident.invalidReasons = invalidReasons;
  incident.reviewReasons = reviewReasons;
  incident.chatDecision = targetResolution.ambiguous
    ? STATUS.ambiguousTarget
    : invalidReasons.length
      ? STATUS.chatInvalid
      : STATUS.chatPassNeedsReview;
  incident.status = incident.chatDecision;
  incident.reviewSummary = [...invalidReasons, ...reviewReasons].join(" ") || "Combat hit sequence passed chat validation.";
  return incident;
}

function collectIncidentsForRow(row, rows, index, lineNumber, incidents) {
  const evaluators = [
    evaluateBombing,
    evaluateBaseRepair,
    evaluateAircraftRepair,
    evaluateBaseCapture,
    evaluateRescue,
    evaluatePilotCapture,
    evaluateRearm,
    evaluateCombatDamage,
  ];
  return evaluators
    .map((evaluator) => evaluator(row, rows, index, lineNumber, incidents))
    .filter(Boolean)
    .map((incident) => defaultIncidentShape(incident));
}

function buildDuplicateKey(incident) {
  return incident.dedupeKey || [
    incident.type,
    incident.actorResolution?.actorKey || "",
    incident.resolvedTargetRef || incident.targetBaseId || "",
    Math.floor(new Date(incident.occurredAtUtc || 0).getTime() / 30000),
    normalizeLookup(incident.rawMessage).replace(/\s+/g, " "),
  ].join(":");
}

function normalizeDedupeMessage(message) {
  return normalizeSimilarityText(message)
    .replace(/\b(the|a|an|on|at|to|our|your|base|runway|rwy|complete|good|hits?)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isDuplicateIncident(existing, candidate) {
  const existingAction = normalizeText(existing.claimedAction || existing.type);
  const candidateAction = normalizeText(candidate.claimedAction || candidate.type);
  if (existingAction !== candidateAction) return false;
  const existingActor = normalizeText(existing.actorResolution?.userId || existing.actorResolution?.acid || existing.actorResolution?.actorKey);
  const candidateActor = normalizeText(candidate.actorResolution?.userId || candidate.actorResolution?.acid || candidate.actorResolution?.actorKey);
  if (!existingActor || existingActor !== candidateActor) return false;
  if ((existing.resolvedTargetRef || existing.targetBaseId) !== (candidate.resolvedTargetRef || candidate.targetBaseId)) return false;
  const delta = Math.abs(new Date(existing.occurredAtUtc || 0).getTime() - new Date(candidate.occurredAtUtc || 0).getTime());
  if (delta > 60000) return false;
  return normalizeDedupeMessage(existing.rawMessage) === normalizeDedupeMessage(candidate.rawMessage)
    || similarityScore(existing.rawMessage, candidate.rawMessage) > 0.8;
}

function compareEffectIdentity(a, b) {
  return a.incidentId === b.incidentId
    && a.effectType === b.effectType
    && a.targetRef === b.targetRef
    && normalizeLookup(a.runway || "") === normalizeLookup(b.runway || "")
    && normalizeLookup(a.forceTag || "") === normalizeLookup(b.forceTag || "");
}

function effectDescriptorFromIncident(incident) {
  return toArray(incident.downstreamEffects).map((effect) => ({
    incidentId: incident.incidentId,
    effectType: effect.effectType,
    targetType: effect.targetType,
    targetRef: effect.targetRef,
    runway: effect.runway || "",
    forceTag: effect.forceTag || "",
    reason: effect.reason || incident.reviewSummary || incident.chatDecision,
    occurredAtUtc: incident.occurredAtUtc,
    after: effect,
  }));
}

function effectiveStatus(incident, byId) {
  const normalized = defaultIncidentShape(incident);
  if (normalized.reviewerDecision === STATUS.manuallyInvalidated) return STATUS.manuallyInvalidated;
  const dependencyRefs = Array.from(new Set([...normalized.parentIncidentIds, ...normalized.dependencyIds]));
  const hasBrokenParent = dependencyRefs.some((parentId) => {
    const parent = byId.get(parentId);
    return parent && [
      STATUS.chatInvalid,
      STATUS.manuallyInvalidated,
      STATUS.dependencyBroken,
      STATUS.ambiguousTarget,
    ].includes(parent.status);
  });
  if (hasBrokenParent) return STATUS.dependencyBroken;
  if (normalized.reviewerDecision === STATUS.manuallyValidated) return STATUS.manuallyValidated;
  return normalized.chatDecision;
}

function incidentAppliesState(status) {
  return status === STATUS.chatPassStateApplied || status === STATUS.manuallyValidated;
}

function replayBaseEffects(activeEffects) {
  const bases = getBases();
  const byBaseId = new Map(bases.map((base) => [normalizeLookup(base.baseId), { ...base }]));
  const baselineStore = readBaselineStore();
  let baselineChanged = false;

  for (const effect of activeEffects) {
    const baseId = normalizeLookup(effect.targetRef);
    const current = byBaseId.get(baseId);
    if (!current) continue;
    if (!baselineStore.bases[baseId]) {
      baselineStore.bases[baseId] = structuredClone(current);
      baselineChanged = true;
    }
  }

  const touchedBaseIds = new Set([
    ...activeEffects.map((effect) => normalizeLookup(effect.targetRef)),
    ...Object.keys(baselineStore.bases || {}),
  ]);
  for (const baseId of touchedBaseIds) {
    const baseline = baselineStore.bases[baseId];
    if (!baseline) continue;
    byBaseId.set(baseId, { ...structuredClone(baseline), validationEffectIds: [] });
  }

  const sortedEffects = activeEffects
    .filter((effect) => !isEffectExpired(effect))
    .slice()
    .sort((a, b) => String(a.occurredAtUtc || "").localeCompare(String(b.occurredAtUtc || "")));
  for (const effect of sortedEffects) {
    const base = byBaseId.get(normalizeLookup(effect.targetId || effect.targetRef));
    if (!base) continue;
    if (effect.after && typeof effect.after === "object") {
      Object.assign(base, structuredClone(effect.after));
      base.baseId = base.baseId || effect.targetId || effect.targetRef;
    } else {
      if (effect.effectType === "base_bombed") {
        base.isBombed = true;
        base.statusText = "bombed";
        base.bombedAtUtc = effect.occurredAtUtc;
        base.repairDueUtc = effect.after?.repairDueUtc || null;
      }
      if (effect.effectType === "base_repaired") {
        base.isBombed = false;
        base.statusText = "operational";
        base.bombedAtUtc = null;
        base.repairDueUtc = null;
      }
      if (effect.effectType === "base_captured") {
        const force = resolveForceByTag(effect.forceTag);
        base.currentOwnerTag = effect.forceTag || base.currentOwnerTag;
        base.currentOwnerForce = force?.force || base.currentOwnerForce;
        base.ownerStatus = base.currentOwnerTag === "LUFT" ? "friendly" : "hostile";
        base.statusText = "captured";
        base.fobExpiryUtc = effect.after?.fobExpiryUtc || null;
      }
    }
    base.validationEffectIds = Array.from(new Set([...(toArray(base.validationEffectIds)), effect.effectId])).filter(Boolean);
    base.updatedAtUtc = nowIso();
  }

  const nextBases = bases.map((base) => {
    const baseId = normalizeLookup(base.baseId);
    if (!byBaseId.has(baseId)) return base;
    const next = byBaseId.get(baseId);
    if (!touchedBaseIds.has(baseId) && baselineStore.bases[baseId]) {
      return next;
    }
    return next;
  });

  if (baselineChanged) writeBaselineStore(baselineStore);
  writeBases(nextBases);
  return nextBases;
}

function buildEffectDescriptorFromIncident(incident) {
  if (toArray(incident.downstreamEffects).length) {
    return toArray(incident.downstreamEffects).map((effect) => ({
      incidentId: incident.incidentId,
      effectType: normalizeText(effect.effectType),
      targetId: normalizeText(effect.targetId || effect.targetRef),
      targetRef: normalizeText(effect.targetId || effect.targetRef),
      runway: normalizeText(effect.runway),
      forceTag: normalizeTag(effect.forceTag),
      before: effect.before ?? null,
      after: effect.after ?? null,
      dependencyRefs: toArray(effect.dependencyRefs),
      reason: normalizeText(effect.reason) || incident.reviewSummary || incident.status,
      occurredAtUtc: incident.occurredAtUtc,
    }));
  }
  return [];
}

function syncEffectStore(incidents) {
  const previousStore = readEffectStore();
  const previousEffects = toArray(previousStore.effects).map((effect) => normalizeEffectRecord(effect));
  const nextEffects = previousEffects.map((effect) => ({ ...effect }));
  const notifications = [];
  const applyingIncidents = incidents.filter((incident) => incidentAppliesState(incident.status));
  const applyingIncidentIds = new Set(applyingIncidents.map((incident) => incident.incidentId));
  const activeByIncidentId = new Map();
  for (const effect of nextEffects.filter((row) => row.status === "active")) {
    if (!activeByIncidentId.has(effect.incidentId)) activeByIncidentId.set(effect.incidentId, []);
    activeByIncidentId.get(effect.incidentId).push(effect);
  }

  for (const effect of nextEffects) {
    if (effect.status !== "active") continue;
    if (applyingIncidentIds.has(effect.incidentId)) continue;
    effect.status = "unwound";
    effect.reversedAtUtc = effect.reversedAtUtc || nowIso();
    notifications.push({
      kind: "effect_reversed",
      incidentId: effect.incidentId,
      effectType: effect.effectType,
      targetRef: effect.targetId || effect.targetRef,
      reason: "Parent incident no longer applies state.",
    });
  }

  for (const incident of applyingIncidents) {
    const preserved = toArray(incident.stateEffectIds)
      .map((effectId) => nextEffects.find((effect) => effect.effectId === effectId))
      .filter(Boolean);
    if (preserved.length) {
      for (const effect of preserved) {
        effect.status = "active";
        effect.reversedAtUtc = null;
      }
      continue;
    }
    const desiredEffects = buildEffectDescriptorFromIncident(incident);
    for (const desiredEffect of desiredEffects) {
      const existing = nextEffects.find((effect) => effect.status === "active" && compareEffectIdentity(effect, desiredEffect));
      if (existing) continue;
      const base = getBases().find((row) => normalizeLookup(row.baseId) === normalizeLookup(desiredEffect.targetId || desiredEffect.targetRef)) || null;
      const effectRecord = normalizeEffectRecord({
        effectId: `ieff_${crypto.randomBytes(6).toString("hex")}`,
        incidentId: desiredEffect.incidentId,
        effectType: desiredEffect.effectType,
        targetId: desiredEffect.targetId || desiredEffect.targetRef,
        runway: desiredEffect.runway || "",
        forceTag: desiredEffect.forceTag || "",
        appliedAtUtc: nowIso(),
        reversedAtUtc: null,
        status: "active",
        before: desiredEffect.before ?? getBaseSnapshot(base),
        after: desiredEffect.after ?? null,
        dependencyRefs: desiredEffect.dependencyRefs || [],
        reason: desiredEffect.reason,
        occurredAtUtc: desiredEffect.occurredAtUtc,
      });
      nextEffects.push(effectRecord);
      notifications.push({
        kind: "effect_applied",
        incidentId: effectRecord.incidentId,
        effectType: effectRecord.effectType,
        targetRef: effectRecord.targetId || effectRecord.targetRef,
        reason: effectRecord.reason,
      });
    }
  }

  writeEffectStore({ effects: nextEffects });
  replayBaseEffects(nextEffects.filter((effect) => effect.status === "active"));
  return { effects: nextEffects, effectNotifications: notifications };
}

function recomputeIncidentGraph(store, effects = []) {
  const incidents = toArray(store.incidents).map((incident) => defaultIncidentShape(incident)).sort((a, b) => sortNewest(a, b) * -1);
  const byId = new Map(incidents.map((incident) => [incident.incidentId, incident]));

  for (const incident of incidents) {
    incident.dependentIncidentIds = [];
  }
  for (const incident of incidents) {
    for (const parentId of incident.parentIncidentIds) {
      const parent = byId.get(parentId);
      if (parent) parent.dependentIncidentIds = Array.from(new Set([...toArray(parent.dependentIncidentIds), incident.incidentId]));
    }
  }

  const damageLedger = new Map();
  for (const incident of incidents.sort((a, b) => String(a.occurredAtUtc || "").localeCompare(String(b.occurredAtUtc || "")))) {
    incident.status = effectiveStatus(incident, byId);
    incident.stateApplied = false;
    incident.stateAppliedAtUtc = null;
    incident.stateEffectIds = [];

    if (incident.type === "base_repair" && incident.status === STATUS.chatPassStateApplied && !incident.parentIncidentIds.length) {
      incident.status = STATUS.chatPassNeedsReview;
      incident.reviewReasons = Array.from(new Set([...toArray(incident.reviewReasons), "No valid parent bombing incident remains."]));
    }

    if (incident.type === "damage_state") {
      const validDamage = (incident.status === STATUS.chatPassNeedsReview || incident.status === STATUS.manuallyValidated || incident.status === STATUS.chatPassStateApplied)
        && !incident.reviewReasons?.includes("missing-parent-attack")
        && !incident.reviewReasons?.includes("ambiguous-target");
      if (!validDamage || !incident.resolvedTargetRef) {
        incident.damageLedgerState = "";
        continue;
      }
      const ledgerKey = incident.resolvedTargetRef;
      const count = Number(damageLedger.get(ledgerKey) || 0) + 1;
      damageLedger.set(ledgerKey, count);
      incident.damageLedgerCount = count;
      incident.damageLedgerState = count >= 3 ? "destroyed" : count >= 2 ? "disabled" : "hit";
      incident.reviewSummary = incident.damageLedgerState === "destroyed"
        ? "Third structurally valid hit advanced target to destroyed."
        : incident.damageLedgerState === "disabled"
          ? "Second structurally valid hit advanced target to disabled."
          : incident.reviewSummary;
    }
  }

  const activeEffectByIncident = new Map();
  for (const effect of effects.filter((effect) => effect.status === "active")) {
    if (!activeEffectByIncident.has(effect.incidentId)) activeEffectByIncident.set(effect.incidentId, []);
    activeEffectByIncident.get(effect.incidentId).push(effect);
  }
  for (const incident of incidents) {
    const allEffects = effects.filter((effect) => effect.incidentId === incident.incidentId);
    const activeEffects = activeEffectByIncident.get(incident.incidentId) || [];
    incident.stateApplied = activeEffects.some((effect) => !isEffectExpired(effect));
    incident.stateAppliedAtUtc = activeEffects[0]?.appliedAtUtc || null;
    incident.stateEffectIds = allEffects.map((effect) => effect.effectId);
  }

  return incidents.sort((a, b) => sortNewest(a, b));
}

function emitStatusNotifications(previousIncidents, nextIncidents, contextLabel = "validator") {
  const previousById = new Map(toArray(previousIncidents).map((incident) => [incident.incidentId, defaultIncidentShape(incident)]));
  const nextById = new Map(toArray(nextIncidents).map((incident) => [incident.incidentId, defaultIncidentShape(incident)]));

  for (const [incidentId, next] of nextById.entries()) {
    const previous = previousById.get(incidentId);
    if (!previous || previous.status !== next.status || previous.stateApplied !== next.stateApplied) {
      const alert = appendValidationAlert({
        incidentId,
        actionType: next.type,
        actor: next.actorResolution?.callsign || next.involvedPeople[0]?.callsign || "unknown",
        target: next.targetBaseLabel || next.rawTargetText || next.resolvedTargetRef || "unknown",
        status: next.status,
        reason: next.reviewSummary || next.invalidReasons.join(" ") || "Validation state changed.",
        reviewHref: `/incidents?incident=${encodeURIComponent(incidentId)}`,
        audienceCapability: "view_validation",
        source: contextLabel,
      });
      next.notificationEventIds = Array.from(new Set([...toArray(next.notificationEventIds), alert.alertId]));
      void notificationService.notify({
        incidentId,
        actionType: next.type,
        actor: next.actorResolution?.callsign || next.involvedPeople[0]?.callsign || "unknown",
        target: next.targetBaseLabel || next.rawTargetText || next.resolvedTargetRef || "unknown",
        status: next.status,
        reason: next.reviewSummary || next.invalidReasons.join(" ") || next.reviewReasons.join(" ") || "Validation state changed.",
        timestampUtc: next.occurredAtUtc || next.updatedAtUtc || nowIso(),
      });
    }
  }
}

function emitEffectNotifications(effectNotifications) {
  for (const item of effectNotifications) {
    const status = item.kind === "effect_applied" ? STATUS.chatPassStateApplied : STATUS.manuallyInvalidated;
    appendValidationAlert({
      incidentId: item.incidentId,
      actionType: item.effectType,
      actor: "validator",
      target: item.targetRef,
      status,
      reason: item.reason,
      reviewHref: `/incidents?incident=${encodeURIComponent(item.incidentId)}`,
      audienceCapability: "view_validation",
      source: "effect_replay",
    });
    void notificationService.notify({
      incidentId: item.incidentId,
      actionType: item.effectType,
      actor: "validator",
      target: item.targetRef,
      status,
      reason: item.reason,
      timestampUtc: nowIso(),
    });
  }
}

function revalidateStore(store, contextLabel = "validator") {
  const previousIncidents = toArray(store.incidents).map((incident) => defaultIncidentShape(incident));
  const preliminaryIncidents = toArray(store.incidents).map((incident) => defaultIncidentShape(incident));
  const firstPass = recomputeIncidentGraph({ incidents: preliminaryIncidents }, []);
  const effectSync = syncEffectStore(firstPass);
  const nextIncidents = recomputeIncidentGraph({ incidents: firstPass }, effectSync.effects);
  const effectNotifications = effectSync.effectNotifications;
  for (const incident of nextIncidents) {
    const previous = previousIncidents.find((row) => row.incidentId === incident.incidentId);
    if (previous && previous.status !== STATUS.dependencyBroken && incident.status === STATUS.dependencyBroken) {
      incident.auditTrail = [
        ...toArray(incident.auditTrail),
        {
          ts: nowIso(),
          action: "dependency_broken",
          actorUsername: "system",
          reason: "A parent or dependency incident no longer applies.",
        },
      ];
    }
  }
  emitStatusNotifications(previousIncidents, nextIncidents, contextLabel);
  emitEffectNotifications(effectNotifications);
  store.incidents = nextIncidents;
  return store;
}

export function ensureValidationIngestion() {
  const rows = readJsonl("data/monitoring/chat.jsonl");
  let state = readIngestState();
  if (!state) {
    state = {
      schemaVersion: 2,
      enabledAtUtc: nowIso(),
      processedChatLineCount: rows.length,
      lastProcessedAtUtc: nowIso(),
      lastIncidentCount: readIncidentStore().incidents.length,
      ingestionMode: "new-chat-only",
    };
    writeIngestState(state);
    return state;
  }

  const start = Number(state.processedChatLineCount || 0);
  if (start >= rows.length) return state;

  const store = readIncidentStore();
  const contextStart = Math.max(0, start - 400);
  const evaluationRows = rows.slice(contextStart);
  let workingIncidents = store.incidents.slice();

  for (let relativeIndex = start - contextStart; relativeIndex < evaluationRows.length; relativeIndex += 1) {
    const row = evaluationRows[relativeIndex];
    const absoluteIndex = contextStart + relativeIndex;
    const lineNumber = absoluteIndex + 1;
    const nextCandidates = collectIncidentsForRow(row, evaluationRows, relativeIndex, lineNumber, workingIncidents);
    for (const incident of nextCandidates) {
      const duplicate = workingIncidents.find((existing) => isDuplicateIncident(existing, incident));
      if (duplicate) {
        console.warn(`[validation-store] duplicate incident dropped: existing=${duplicate.incidentId} duplicate=${incident.incidentId}`);
        continue;
      }
      incident.auditTrail = [
        ...toArray(incident.auditTrail),
        {
          ts: nowIso(),
          action: "incident_created",
          actorUsername: "system",
          reason: "Chat claim ingested",
        },
      ];
      workingIncidents.push(incident);
      appendIncidentEvent({
        action: "incident_created",
        incidentId: incident.incidentId,
        status: incident.status,
        sourceRef: incident.rawSourceRefs[0] || null,
      });
      linkIncidentToPeople(incident);
    }
  }

  store.incidents = workingIncidents;
  revalidateStore(store, "ingest");
  writeIncidentStore(store);

  state = {
    ...state,
    schemaVersion: 2,
    ingestionMode: "new-chat-only",
    processedChatLineCount: rows.length,
    lastProcessedAtUtc: nowIso(),
    lastIncidentCount: store.incidents.length,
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
  const effects = readEffectStore().effects;
  const summary = {
    total: incidents.length,
    [STATUS.chatInvalid]: 0,
    [STATUS.chatPassNeedsReview]: 0,
    [STATUS.chatPassStateApplied]: 0,
    [STATUS.manuallyInvalidated]: 0,
    [STATUS.manuallyValidated]: 0,
    [STATUS.dependencyBroken]: 0,
    [STATUS.ambiguousTarget]: 0,
  };
  for (const incident of incidents) summary[incident.status] = Number(summary[incident.status] || 0) + 1;
  return {
    incidents,
    summary,
    effects,
    expiringTimers: effects
      .filter((effect) => effect.status === "active" && (effect.after?.repairDueUtc || effect.after?.fobExpiryUtc))
      .map((effect) => ({
        incident: incidents.find((incident) => incident.incidentId === effect.incidentId) || null,
        effect: {
          baseId: effect.targetRef,
          repairDueUtc: effect.after?.repairDueUtc || null,
          fobExpiryUtc: effect.after?.fobExpiryUtc || null,
        },
      }))
      .sort((a, b) => String(a.effect.repairDueUtc || a.effect.fobExpiryUtc || "").localeCompare(String(b.effect.repairDueUtc || b.effect.fobExpiryUtc || ""))),
    alerts: listValidationAlerts().slice(0, 60),
  };
}

export function getValidationDashboardData() {
  const validation = getValidationSummary();
  return {
    summary: validation.summary,
    expiringTimers: validation.expiringTimers,
    alerts: validation.alerts || [],
    effects: validation.effects || [],
    incidents: validation.incidents,
  };
}

export function getIncidentDetail(incidentRef) {
  const incidents = listIncidents();
  const incident = incidents.find((row) => normalizeLookup(row.incidentId) === normalizeLookup(incidentRef)) || null;
  if (!incident) return null;
  const incidentEvents = getIncidentEvents();
  const people = listPeople();
  const bases = getBases();
  const forces = getForceRegistry();
  const validation = getValidationSummary();
  const linkedPeople = people.filter((person) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId)));
  const linkedBases = bases.filter((base) => [incident.targetBaseId, ...toArray(incident.involvedBaseIds)].some((baseId) => normalizeLookup(baseId) === normalizeLookup(base.baseId)));
  const linkedForces = forces.filter((force) => toArray(incident.involvedForceTags).some((tag) => normalizeLookup(tag) === normalizeLookup(force.tag)));
  const downstream = incidents.filter((row) => toArray(row.parentIncidentIds).concat(toArray(row.dependencyIds)).some((dependencyId) => normalizeLookup(dependencyId) === normalizeLookup(incident.incidentId)));
  const parents = incidents.filter((row) => toArray(incident.parentIncidentIds).concat(toArray(incident.dependencyIds)).some((dependencyId) => normalizeLookup(dependencyId) === normalizeLookup(row.incidentId)));
  const notifications = (validation.alerts || []).filter((row) => normalizeLookup(row.incidentId) === normalizeLookup(incident.incidentId));
  const effectHistory = toArray(validation.effects).filter((effect) => normalizeLookup(effect.incidentId) === normalizeLookup(incident.incidentId));
  return {
    incident,
    linkedPeople,
    linkedBases,
    linkedForces,
    downstream,
    parents,
    notifications,
    effectHistory,
    sourceMessages: incident.rawSourceRefs || [],
    combinedHistory: [
      ...toArray(incident.auditTrail).map((item) => ({
        kind: "incident",
        at: item.ts,
        title: String(item.action || "incident").replaceAll("_", " "),
        summary: item.reason || "Incident change",
      })),
      ...incidentEvents
        .filter((row) => normalizeLookup(row.incidentId) === normalizeLookup(incident.incidentId))
        .map((row) => ({
          kind: "event",
          at: row.ts,
          title: String(row.action || "incident event").replaceAll("_", " "),
          summary: row.reason || row.result || "Incident event",
        })),
    ].sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))),
  };
}

export function mutateIncident({ session, incidentRef, patch, reason }) {
  if (!normalizeText(reason)) throw new Error("Reason is required.");
  const store = readIncidentStore();
  const index = store.incidents.findIndex((incident) => normalizeLookup(incident.incidentId) === normalizeLookup(incidentRef));
  if (index < 0) throw new Error("Incident not found.");
  const previous = defaultIncidentShape(structuredClone(store.incidents[index]));
  const next = defaultIncidentShape(structuredClone(store.incidents[index]));

  if (patch.result !== undefined) {
    const manualStatus = resolveManualStatus(patch.result);
    if (!manualStatus || !VALID_REVIEW_OUTCOMES.has(manualStatus)) throw new Error("Unsupported incident status.");
    next.reviewerDecision = manualStatus === STATUS.chatPassNeedsReview || manualStatus === STATUS.chatInvalid || manualStatus === STATUS.ambiguousTarget ? "" : manualStatus;
    if (!next.reviewerDecision) next.chatDecision = manualStatus;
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
  if (patch.targetBaseId !== undefined) {
    next.targetBaseId = normalizeText(patch.targetBaseId);
    next.resolvedTargetRef = next.targetBaseId || next.resolvedTargetRef;
    next.resolvedTargetType = next.targetBaseId ? "base" : next.resolvedTargetType;
  }
  if (patch.resolvedRunway !== undefined) next.resolvedRunway = normalizeText(patch.resolvedRunway);

  const changedFields = [];
  for (const field of ["reviewerDecision", "reviewerNotes", "invalidationReason", "claimedAction", "targetBaseId", "resolvedRunway", "chatDecision"]) {
    if (JSON.stringify(previous?.[field] ?? null) !== JSON.stringify(next?.[field] ?? null)) changedFields.push(field);
  }
  if (!changedFields.length) {
    return {
      noOp: true,
      previous,
      next: previous,
    };
  }

  next.reviewer = {
    username: session.identity.username,
    memberId: session.member?.memberId || "",
  };
  next.reviewSummary = normalizeText(reason);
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
  revalidateStore(store, "review");
  writeIncidentStore(store);
  appendIncidentEvent({
    action: "incident_reviewed",
    incidentId: next.incidentId,
    actorUsername: session.identity.username,
    reason,
    patch,
  });
  appendSiteAudit({
    category: "incident",
    action: "update_incident",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: next.incidentId,
    targetLabel: next.type,
    reason,
    before: previous,
    after: store.incidents[index],
  });
  return { previous, next: store.incidents[index] };
}

export function getIncidentEvents() {
  return readJsonl(INCIDENT_EVENT_PATH).reverse();
}

export function getValidationAlerts() {
  return listValidationAlerts();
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
    validationAlerts: listValidationAlerts().slice(0, 30),
  };
}
