import crypto from "node:crypto";
import { appendSiteAudit } from "./audit-log.js";
import { ensurePersonRecord, linkIncidentToPeople, listPeople } from "./people-store.js";
import { appendJsonl, readJson, readJsonl, writeJson } from "./repo-store.js";

const INCIDENT_STORE_PATH = "data/intel/incidents.json";
const INGEST_STATE_PATH = "data/intel/validation-state.json";
const INCIDENT_EVENT_PATH = "data/intel/incident-events.jsonl";
const INCIDENT_EFFECT_STORE_PATH = "data/intel/incident-effects.json";
const INCIDENT_BASELINE_STORE_PATH = "data/intel/incident-baselines.json";
const VALIDATION_ALERT_PATH = "data/intel/validation-alerts.jsonl";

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
    schemaVersion: 1,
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

function normalizeLegacyStatus(status) {
  switch (normalizeLookup(status)) {
    case "auto-validated":
    case "validated":
      return STATUS.chatPassStateApplied;
    case "provisionally valid":
    case "pending":
      return STATUS.chatPassNeedsReview;
    case "invalidated":
      return STATUS.manuallyInvalidated;
    case "dependency-broken":
      return STATUS.dependencyBroken;
    case "weak-evidence":
    case "disputed":
    case "disputed-risk":
    default:
      return STATUS.chatInvalid;
  }
}

function defaultIncidentShape(value = {}) {
  const chatDecision = value.chatDecision || normalizeLegacyStatus(value.status || value.result);
  const reviewerDecision = value.reviewerDecision
    || (normalizeLookup(value.result) === "validated" ? STATUS.manuallyValidated : normalizeLookup(value.result) === "invalidated" ? STATUS.manuallyInvalidated : "");
  const status = value.status || reviewerDecision || chatDecision;
  return {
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
    result: status,
    parserConfidence: value.parserConfidence || "",
    parsingNotes: toArray(value.parsingNotes),
    ruleChecks: toArray(value.ruleChecks),
    status,
    chatDecision,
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
    auditTrail: toArray(value.auditTrail),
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
    schemaVersion: 1,
    updatedAtUtc: store.updatedAtUtc || nowIso(),
    effects: toArray(store.effects),
  };
}

function writeEffectStore(store) {
  writeJson(INCIDENT_EFFECT_STORE_PATH, {
    schemaVersion: 1,
    updatedAtUtc: nowIso(),
    effects: toArray(store.effects),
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
    return normalizeLookup(person.currentCallsign) === normalizeLookup(callsign)
      || toArray(person.identity?.geoFsUserIds).some((item) => normalizeLookup(item) === normalizeLookup(userId))
      || toArray(person.identity?.acidIds).some((item) => normalizeLookup(item) === normalizeLookup(acid))
      || normalizeLookup(person.memberId) === normalizeLookup(row.memberId);
  }) || null;
  const fallbackTag = parseTagsFromCallsign(callsign).find(Boolean) || "";
  const fallbackForce = resolveForceByTag(fallbackTag);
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
  if (Object.keys(activeState || {}).length) {
    return activeState;
  }
  return readJson("data/monitoring/global-map-state.json", {});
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
  const rows = Object.values(getPreferredLiveState() || {});
  return rows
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
  const liveTargets = buildLiveTargetIndex().filter((target) => target.actorKey !== actor.actorKey);
  const exact = liveTargets.filter((target) => target.normalizedCallsign === cleanedToken);
  if (exact.length === 1) {
    return {
      resolvedTargetRef: exact[0].actorKey,
      resolvedTargetType: "player",
      confidence: "exact",
      candidates: exact.map((target) => target.callsign),
      reasoning: "Exact current callsign match.",
      ambiguous: false,
    };
  }

  const shortened = liveTargets.filter((target) => {
    const current = target.normalizedCallsign;
    return current.startsWith(cleanedToken) || cleanedToken.startsWith(current) || current.includes(cleanedToken);
  });
  if (shortened.length === 1) {
    return {
      resolvedTargetRef: shortened[0].actorKey,
      resolvedTargetType: "player",
      confidence: "shortened",
      candidates: shortened.map((target) => target.callsign),
      reasoning: "Unique shortened callsign match against current live players.",
      ambiguous: false,
    };
  }

  const continuity = buildRecentTargetContinuity(actor.actorKey, incidents).find((incident) => {
    if (!cleanedToken || !incident.rawTargetText) return false;
    const continuityToken = normalizeCombatCallsign(incident.rawTargetText);
    return continuityToken === cleanedToken
      || continuityToken.startsWith(cleanedToken)
      || cleanedToken.startsWith(continuityToken)
      || continuityToken.includes(cleanedToken);
  });
  if (continuity) {
    return {
      resolvedTargetRef: continuity.resolvedTargetRef,
      resolvedTargetType: continuity.resolvedTargetType,
      confidence: "continuity",
      candidates: [continuity.rawTargetText || continuity.resolvedTargetRef],
      reasoning: "Recent attacker target continuity matched the same token.",
      ambiguous: false,
    };
  }

  const recentContinuityTargets = Array.from(new Set(
    buildRecentTargetContinuity(actor.actorKey, incidents)
      .map((incident) => incident.resolvedTargetRef)
      .filter(Boolean),
  ));
  if (cleanedToken && recentContinuityTargets.length === 1) {
    const target = liveTargets.find((candidate) => candidate.actorKey === recentContinuityTargets[0]);
    return {
      resolvedTargetRef: recentContinuityTargets[0],
      resolvedTargetType: "player",
      confidence: "continuity",
      candidates: [target?.callsign || recentContinuityTargets[0]],
      reasoning: "Recent attacker target continuity provided a single deterministic target.",
      ambiguous: false,
    };
  }

  const nearbyChat = contextRows
    .slice(-40)
    .filter((row) => normalizeLookup(row.message).includes(normalizeLookup(token)))
    .map((row) => normalizeText(row.callsign || row.cs))
    .filter(Boolean);
  const nearbyLive = shortened.length > 1
    ? shortened
        .map((target) => ({
          ...target,
          distanceNm: distanceNm(Number(currentRow.lat), Number(currentRow.lon), target.lat, target.lon),
        }))
        .filter((target) => Number.isFinite(target.distanceNm))
        .sort((a, b) => a.distanceNm - b.distanceNm)
    : [];

  if (nearbyLive.length === 1) {
    return {
      resolvedTargetRef: nearbyLive[0].actorKey,
      resolvedTargetType: "player",
      confidence: "proximity",
      candidates: nearbyLive.map((target) => target.callsign),
      reasoning: "Location proximity tiebreak resolved the candidate set.",
      ambiguous: false,
    };
  }

  return {
    resolvedTargetRef: "",
    resolvedTargetType: "player",
    confidence: "ambiguous",
    candidates: Array.from(new Set([...exact, ...shortened].map((target) => target.callsign).concat(nearbyChat))).filter(Boolean),
    reasoning: "Multiple plausible live targets remained after exact, shortened, continuity, and nearby-chat resolution.",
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
  if (isPluralClaim(message)) invalidReasons.push("Plural or vague bombing claims cannot auto-apply state.");
  checks.push(makeCheck("icao_required", "Explicit ICAO", Boolean(base), base ? `Target ${base.icao}` : "No explicit ICAO found."));
  if (!base) invalidReasons.push("Bombing claims require an explicit ICAO target.");
  checks.push(makeCheck("runway_required", "Explicit runway", Boolean(runway), runway ? `Runway ${runway}` : "Runway number missing."));
  if (!runway) invalidReasons.push("Bombing claims require explicit runway numbers.");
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
  if (!hasDeclaration) invalidReasons.push("Bombing requires a prior ICAO and runway declaration from the same actor.");
  if (!hasAway) invalidReasons.push("Bombing requires a prior bombs-away declaration from the same actor.");
  if (!targetConsistent) invalidReasons.push("Bombing target ICAO/runway changed during the sequence.");
  if (!hasHit) invalidReasons.push("Bombing state only applies from a good-hits style resolution message.");
  checks.push(makeCheck("stable_actor", "Stable actor identity", actor.strength >= 2, actor.strength >= 2 ? actor.actorKey : "Actor identity too weak."));
  if (actor.strength < 2) invalidReasons.push("Actor identity is too weak for automatic state application.");

  const incident = createBaseIncidentBase({ row, lineNumber, actor, type: "bombing", message, base, runway });
  incident.ruleChecks = checks;
  incident.invalidReasons = invalidReasons;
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
  incident.chatDecision = invalidReasons.length ? STATUS.chatInvalid : STATUS.chatPassStateApplied;
  incident.status = incident.chatDecision;
  incident.reviewSummary = invalidReasons.length ? invalidReasons.join(" ") : "Structured bombing claim passed chat validation.";
  incident.parentIncidentIds = [];
  incident.dedupeKey = `bombing:${actor.actorKey}:${incident.targetBaseId}:${runway}:${normalizeLookup(message).replace(/\s+/g, " ")}`;
  incident.downstreamEffects = incident.chatDecision === STATUS.chatPassStateApplied ? [{
    effectType: "base_bombed",
    targetType: "base",
    targetRef: incident.targetBaseId,
    runway,
    repairDueUtc: new Date(new Date(incident.occurredAtUtc).getTime() + readRules().baseBombDurationHours * 3600000).toISOString(),
    reason: "Validated bombing claim",
  }] : [];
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
    .sort((a, b) => sortNewest(a, b))
    .find(Boolean) || null;
  const invalidReasons = [];
  const reviewReasons = [];
  const checks = [
    makeCheck("icao_required", "Explicit ICAO", Boolean(base), base ? `Target ${base.icao}` : "No explicit ICAO found."),
    makeCheck("repair_start", "Repair start exists", Boolean(start), start ? "Repair start located." : "No repair start message found."),
    makeCheck("same_icao", "Same ICAO across repair flow", Boolean(start && base && normalizeTag(startIcao) === normalizeTag(base.icao)), start ? `${startIcao || "unknown"} -> ${base?.icao || "unknown"}` : "No start ICAO to compare."),
    makeCheck("timing_gate", "At least 60 seconds", elapsedSeconds >= 60, `${elapsedSeconds || 0}s elapsed.`),
    makeCheck("prior_bomb_state", "Prior bombed state exists", Boolean(parentBomb), parentBomb ? parentBomb.incidentId : "No prior bombing incident found."),
  ];
  if (!base) invalidReasons.push("Base repair requires an explicit ICAO.");
  if (!start) invalidReasons.push("Repair completion requires a prior repair start message from the same actor.");
  if (start && base && normalizeTag(startIcao) !== normalizeTag(base.icao)) invalidReasons.push("Repair start and complete messages must reference the same ICAO.");
  if (start && elapsedSeconds < 60) invalidReasons.push("Repair completion occurred before 60 seconds elapsed.");
  if (!parentBomb) reviewReasons.push("No current valid bombed state could be linked to this repair.");

  const incident = createBaseIncidentBase({ row, lineNumber, actor, type: "base_repair", message, base, runway: "" });
  incident.ruleChecks = checks;
  incident.invalidReasons = invalidReasons;
  incident.reviewReasons = reviewReasons;
  incident.parentIncidentIds = parentBomb ? [parentBomb.incidentId] : [];
  incident.sequenceKey = `base_repair:${actor.actorKey}:${incident.targetBaseId}`;
  incident.dedupeKey = `base_repair:${actor.actorKey}:${incident.targetBaseId}:${Math.floor(new Date(incident.occurredAtUtc).getTime() / 60000)}`;
  if (invalidReasons.length) incident.chatDecision = STATUS.chatInvalid;
  else if (!parentBomb) incident.chatDecision = STATUS.chatPassNeedsReview;
  else incident.chatDecision = STATUS.chatPassStateApplied;
  incident.status = incident.chatDecision;
  incident.reviewSummary = [...invalidReasons, ...reviewReasons].join(" ") || "Structured base repair sequence passed chat validation.";
  incident.downstreamEffects = incident.chatDecision === STATUS.chatPassStateApplied ? [{
    effectType: "base_repaired",
    targetType: "base",
    targetRef: incident.targetBaseId,
    reason: "Validated base repair sequence",
  }] : [];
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
  if (!base) invalidReasons.push("Base capture requires an explicit ICAO.");
  if (!forceTag) invalidReasons.push("Base capture requires an explicit force tag.");
  if (!start) invalidReasons.push("Base capture completion requires a prior capture start from the same actor.");
  if (start && base && normalizeTag(startIcao) !== normalizeTag(base.icao)) invalidReasons.push("Capture start and complete ICAO must match.");
  if (start && forceTag && normalizeTag(startForce) !== normalizeTag(forceTag)) invalidReasons.push("Capture start and complete force tag must match.");
  if (start && elapsedSeconds < 600) invalidReasons.push("Base capture completion occurred before 600 seconds elapsed.");

  const incident = createBaseIncidentBase({ row, lineNumber, actor, type: "base_capture", message, base, runway: "", forceTag });
  incident.ruleChecks = checks;
  incident.invalidReasons = invalidReasons;
  incident.sequenceKey = `base_capture:${actor.actorKey}:${incident.targetBaseId}:${forceTag}`;
  incident.dedupeKey = `base_capture:${actor.actorKey}:${incident.targetBaseId}:${forceTag}:${Math.floor(new Date(incident.occurredAtUtc).getTime() / 60000)}`;
  incident.chatDecision = invalidReasons.length ? STATUS.chatInvalid : STATUS.chatPassStateApplied;
  incident.status = incident.chatDecision;
  incident.reviewSummary = invalidReasons.join(" ") || "Structured base capture sequence passed chat validation.";
  incident.downstreamEffects = incident.chatDecision === STATUS.chatPassStateApplied ? [{
    effectType: "base_captured",
    targetType: "base",
    targetRef: incident.targetBaseId,
    forceTag,
    reason: "Validated base capture sequence",
    fobExpiryUtc: new Date(new Date(incident.occurredAtUtc).getTime() + readRules().capturedFobDurationHours * 3600000).toISOString(),
  }] : [];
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
  const missileStart = findPriorEvent(rows, index, actor.actorKey, (text) => /\b(lock|fox|fire|away)\b/.test(text), 10);
  const gunsStart = findPriorEvent(rows, index, actor.actorKey, (text) => /\b(guns on|guns)\b/.test(text), 10);
  const parentCandidates = [
    missileStart ? { kind: "missile", ...missileStart } : null,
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
  if (!parent) invalidReasons.push("Damage claims require a prior lock/fire or guns-on sequence.");
  if (parent && elapsedSeconds < 5) invalidReasons.push("Damage claims cannot resolve earlier than 5 seconds after fire/guns.");
  if (targetResolution.ambiguous) invalidReasons.push("Target remained ambiguous.");
  if (targetResolution.resolvedTargetRef && parent) {
    const parentTarget = extractCombatTargetToken(parent.row.message);
    if (parentTarget && normalizeCallsignToken(parentTarget) && normalizeCallsignToken(parentTarget) !== normalizeCallsignToken(rawTargetText || parentTarget)) {
      invalidReasons.push("Target mismatch between attack declaration and damage claim.");
    }
  }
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
    claimedAction: "hit",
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
    makeCheck("timing_gate", "At least 5 seconds", elapsedSeconds >= 5, `${elapsedSeconds || 0}s elapsed.`),
    makeCheck("target_resolved", "Single target resolved", !targetResolution.ambiguous && Boolean(targetResolution.resolvedTargetRef), targetResolution.reasoning),
  ];
  incident.invalidReasons = invalidReasons;
  incident.chatDecision = targetResolution.ambiguous ? STATUS.ambiguousTarget : invalidReasons.length ? STATUS.chatInvalid : STATUS.chatPassNeedsReview;
  incident.status = incident.chatDecision;
  incident.reviewSummary = invalidReasons.join(" ") || "Combat hit sequence passed chat validation.";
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
  return normalizeLookup(message)
    .replace(/[^a-z0-9\s/]/g, " ")
    .replace(/\b(the|a|an|on|at|to|our|your|base|runway|rwy|complete|good|hits?)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isDuplicateIncident(existing, candidate) {
  if (buildDuplicateKey(existing) === buildDuplicateKey(candidate)) return true;
  if (existing.type !== candidate.type) return false;
  if (existing.actorResolution?.actorKey !== candidate.actorResolution?.actorKey) return false;
  if ((existing.resolvedTargetRef || existing.targetBaseId) !== (candidate.resolvedTargetRef || candidate.targetBaseId)) return false;
  const delta = Math.abs(new Date(existing.occurredAtUtc || 0).getTime() - new Date(candidate.occurredAtUtc || 0).getTime());
  if (
    existing.sequenceKey
    && candidate.sequenceKey
    && existing.sequenceKey === candidate.sequenceKey
    && delta <= 120000
    && normalizeDedupeMessage(existing.rawMessage) === normalizeDedupeMessage(candidate.rawMessage)
  ) return true;
  if (delta > 60000) return false;
  return normalizeDedupeMessage(existing.rawMessage) === normalizeDedupeMessage(candidate.rawMessage);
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
  const hasBrokenParent = normalized.parentIncidentIds.some((parentId) => {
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

  const sortedEffects = activeEffects.slice().sort((a, b) => String(a.occurredAtUtc || "").localeCompare(String(b.occurredAtUtc || "")));
  for (const effect of sortedEffects) {
    const base = byBaseId.get(normalizeLookup(effect.targetRef));
    if (!base) continue;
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

function syncEffectStore(incidents) {
  const previousStore = readEffectStore();
  const previousEffects = toArray(previousStore.effects);
  const activeIncidents = incidents.filter((incident) => incidentAppliesState(incident.status));
  const desiredEffects = activeIncidents.flatMap((incident) => effectDescriptorFromIncident(incident));
  const nextEffects = [];
  const notifications = [];

  for (const previousEffect of previousEffects) {
    const stillActive = desiredEffects.find((effect) => compareEffectIdentity(effect, previousEffect));
    if (stillActive) {
      nextEffects.push({
        ...previousEffect,
        after: stillActive.after,
        status: "active",
        reversedAtUtc: null,
      });
      continue;
    }
    nextEffects.push({
      ...previousEffect,
      status: "reversed",
      reversedAtUtc: previousEffect.reversedAtUtc || nowIso(),
    });
    notifications.push({
      kind: "effect_reversed",
      incidentId: previousEffect.incidentId,
      effectType: previousEffect.effectType,
      targetRef: previousEffect.targetRef,
      reason: "Parent incident no longer applies state.",
    });
  }

  for (const desiredEffect of desiredEffects) {
    const existing = nextEffects.find((effect) => compareEffectIdentity(effect, desiredEffect));
    if (existing) continue;
    const effectRecord = {
      effectId: `ieff_${crypto.randomBytes(6).toString("hex")}`,
      incidentId: desiredEffect.incidentId,
      effectType: desiredEffect.effectType,
      targetType: desiredEffect.targetType,
      targetRef: desiredEffect.targetRef,
      runway: desiredEffect.runway || "",
      forceTag: desiredEffect.forceTag || "",
      appliedAtUtc: nowIso(),
      reversedAtUtc: null,
      status: "active",
      before: null,
      after: desiredEffect.after,
      dependencyRefs: [],
      reason: desiredEffect.reason,
      occurredAtUtc: desiredEffect.occurredAtUtc,
    };
    nextEffects.push(effectRecord);
    notifications.push({
      kind: "effect_applied",
      incidentId: effectRecord.incidentId,
      effectType: effectRecord.effectType,
      targetRef: effectRecord.targetRef,
      reason: effectRecord.reason,
    });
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
      const validDamage = incident.status === STATUS.chatPassNeedsReview || incident.status === STATUS.manuallyValidated || incident.status === STATUS.chatPassStateApplied;
      if (!validDamage || !incident.resolvedTargetRef) {
        incident.damageLedgerState = "";
        continue;
      }
      const ledgerKey = `${incident.actorResolution?.actorKey || "actor"}:${incident.resolvedTargetRef}`;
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
    const activeEffects = activeEffectByIncident.get(incident.incidentId) || [];
    incident.stateApplied = activeEffects.length > 0;
    incident.stateAppliedAtUtc = activeEffects[0]?.appliedAtUtc || null;
    incident.stateEffectIds = activeEffects.map((effect) => effect.effectId);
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
  }
}

function revalidateStore(store, contextLabel = "validator") {
  const previousIncidents = toArray(store.incidents).map((incident) => defaultIncidentShape(incident));
  const preliminaryIncidents = toArray(store.incidents).map((incident) => defaultIncidentShape(incident));
  const firstPass = recomputeIncidentGraph({ incidents: preliminaryIncidents }, []);
  const effectSync = syncEffectStore(firstPass);
  const nextIncidents = recomputeIncidentGraph({ incidents: firstPass }, effectSync.effects);
  const effectNotifications = effectSync.effectNotifications;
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
      if (workingIncidents.some((existing) => isDuplicateIncident(existing, incident))) continue;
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
