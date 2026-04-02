import crypto from "node:crypto";
import { appendSiteAudit } from "./audit-log.js";
import { appendJsonl, readJson, readJsonl, writeJson } from "./repo-store.js";

const PEOPLE_PATH = "data/intel/people.json";
const PEOPLE_EVENT_PATH = "data/intel/people-events.jsonl";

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

function normalizeStringArray(value) {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeText(item)).filter(Boolean);
  }
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseTagsFromCallsign(callsign) {
  const text = String(callsign || "").toUpperCase();
  const tags = [];
  for (const match of text.matchAll(/\[([A-Z0-9-]{1,16})\]/g)) tags.push(match[1]);
  for (const match of text.matchAll(/\(([A-Z0-9-]{1,16})\)/g)) tags.push(match[1]);
  return Array.from(new Set(tags));
}

function makeStore() {
  return {
    schemaVersion: 1,
    bootstrapVersion: 0,
    updatedAtUtc: nowIso(),
    people: [],
  };
}

function readPeopleStore() {
  const store = readJson(PEOPLE_PATH, null);
  if (!store || typeof store !== "object") return makeStore();
  return {
    schemaVersion: Number(store.schemaVersion || 1),
    bootstrapVersion: Number(store.bootstrapVersion || 0),
    updatedAtUtc: store.updatedAtUtc || nowIso(),
    people: Array.isArray(store.people) ? store.people : [],
  };
}

function writePeopleStore(store) {
  writeJson(PEOPLE_PATH, {
    ...store,
    bootstrapVersion: Number(store.bootstrapVersion || 1),
    updatedAtUtc: nowIso(),
  });
}

function findMemberById(memberId) {
  const members = readJson("data/personnel/members.json", []);
  return members.find((row) => normalizeText(row.memberId) === normalizeText(memberId)) || null;
}

function listMembers() {
  return readJson("data/personnel/members.json", []);
}

function listPatrols() {
  return readJsonl("data/patrols/patrol-logs.jsonl");
}

function listMonitoringPlayers() {
  const activeState = readJson("data/monitoring/active-state.json", {});
  const globalMapState = readJson("data/monitoring/global-map-state.json", {});
  const state = Object.keys(activeState || {}).length ? activeState : globalMapState;
  return Object.values(state || {});
}

function listRecentChatRows() {
  return readJsonl("data/monitoring/chat.jsonl").slice(-500);
}

function emptyHistoryEntry(value, observedAtUtc, sourceRef, extra = {}) {
  return {
    value,
    observedAtUtc: observedAtUtc || nowIso(),
    sourceRef: sourceRef || null,
    ...extra,
  };
}

function ensureUniqueHistory(history, value, observedAtUtc, sourceRef, extra = {}) {
  const text = normalizeText(value);
  if (!text) return history;
  const current = toArray(history);
  const exists = current.some((item) => normalizeLookup(item?.value) === normalizeLookup(text));
  if (exists) return current;
  return [...current, emptyHistoryEntry(text, observedAtUtc, sourceRef, extra)];
}

function ensureUniqueIdentityValue(values, value) {
  const text = normalizeText(value);
  if (!text) return toArray(values);
  const current = toArray(values);
  if (current.some((item) => normalizeLookup(item) === normalizeLookup(text))) return current;
  return [...current, text];
}

function ensureUniqueLink(links, value) {
  const text = normalizeText(value);
  if (!text) return toArray(links);
  const current = toArray(links);
  if (current.includes(text)) return current;
  return [...current, text];
}

function buildIndex(people) {
  const byRef = new Map();
  for (const person of people) {
    if (!person || person.mergedIntoPersonId) continue;
    const keys = [
      person.personId,
      person.memberId,
      ...(person.identity?.geofsUserIds || []),
      ...(person.identity?.acidIds || []),
      ...(person.identity?.memberIds || []),
      ...(person.identity?.accountIds || []),
      ...(person.identity?.alternativeIds || []),
      person.currentCallsign,
      ...(person.callsignHistory || []).map((item) => item?.value),
      ...(person.tagHistory || []).map((item) => item?.value),
      ...(person.forceHistory || []).flatMap((item) => [item?.forceTag, item?.value]),
      ...(person.identity?.discordUserIds || []),
      ...(person.identity?.discordLinks || []),
    ];
    for (const key of keys) {
      const lookup = normalizeLookup(key);
      if (lookup) byRef.set(lookup, person);
    }
  }
  return byRef;
}

function findPersonMatch(people, observation = {}) {
  const byRef = buildIndex(people);
  const strongRefs = [
    observation.personId,
    observation.memberId,
    observation.userId,
    observation.acid,
    ...(Array.isArray(observation.accountIds) ? observation.accountIds : []),
    ...(Array.isArray(observation.alternativeIds) ? observation.alternativeIds : []),
    observation.callsign,
    observation.discordUserId,
    ...(Array.isArray(observation.discordLinks) ? observation.discordLinks : []),
  ];
  for (const value of strongRefs) {
    const match = byRef.get(normalizeLookup(value));
    if (match) return match;
  }

  const aliasRefs = Array.isArray(observation.aliases) ? observation.aliases : [];
  const canUseAliasMatch = !normalizeText(observation.memberId) && !normalizeText(observation.userId) && !normalizeText(observation.acid);
  if (canUseAliasMatch) {
    for (const value of aliasRefs) {
      const lookup = normalizeLookup(value);
      if (!lookup) continue;
      const candidates = people.filter((person) => {
        return !person.mergedIntoPersonId &&
          toArray(person.aliases).some((alias) => normalizeLookup(alias) === lookup);
      });
      if (candidates.length === 1) return candidates[0];
    }
  }

  return null;
}

function deriveShortName(record) {
  return (
    normalizeText(record.referredName) ||
    normalizeText(record.identity?.discordDisplayName) ||
    normalizeText(record.actualName) ||
    normalizeText(record.currentCallsign) ||
    normalizeText(record.displayName) ||
    "Unknown"
  );
}

function createEmptyPerson(observation = {}) {
  const observedAtUtc = observation.observedAtUtc || nowIso();
  const personId = `prs_${crypto.randomBytes(6).toString("hex")}`;
  const currentCallsign = normalizeText(observation.callsign);
  const currentForceTag = normalizeTag(observation.forceTag);
  return {
    personId,
    memberId: normalizeText(observation.memberId),
    createdAtUtc: observedAtUtc,
    updatedAtUtc: observedAtUtc,
    currentCallsign,
    displayName: normalizeText(observation.displayName) || currentCallsign || "Unknown",
    actualName: normalizeText(observation.actualName),
    referredName: normalizeText(observation.referredName),
    nickname: normalizeText(observation.nickname),
    dossierStatus: normalizeText(observation.dossierStatus) || "active",
    uncertaintyNotes: normalizeText(observation.uncertaintyNotes),
    confidenceLabel: normalizeText(observation.confidenceLabel) || "partial",
    currentForceTag,
    currentForceName: normalizeText(observation.forceName),
    lastSeenForceTag: currentForceTag,
    lastSeenForceName: normalizeText(observation.forceName),
    currentStatus: "observed",
    currentAircraft: normalizeText(observation.aircraft),
    currentGeo: observation.lat != null && observation.lon != null ? { lat: Number(observation.lat), lon: Number(observation.lon) } : null,
    currentRegion: normalizeText(observation.region),
    lastSeenAtUtc: observedAtUtc,
    sightingCount: observation.callsign ? 1 : 0,
    sightings: observation.callsign ? [emptyHistoryEntry(currentCallsign || observation.displayName || "unknown", observedAtUtc, observation.sourceRef, {
      aircraft: normalizeText(observation.aircraft),
      forceTag: currentForceTag,
      forceName: normalizeText(observation.forceName),
      lat: Number.isFinite(Number(observation.lat)) ? Number(observation.lat) : null,
      lon: Number.isFinite(Number(observation.lon)) ? Number(observation.lon) : null,
      message: normalizeText(observation.message),
      baseId: normalizeText(observation.baseId),
    })] : [],
    callsignHistory: currentCallsign ? [emptyHistoryEntry(currentCallsign, observedAtUtc, observation.sourceRef)] : [],
    tagHistory: parseTagsFromCallsign(currentCallsign).map((tag) => emptyHistoryEntry(tag, observedAtUtc, observation.sourceRef)),
    forceHistory: currentForceTag || observation.forceName ? [emptyHistoryEntry(currentForceTag || observation.forceName, observedAtUtc, observation.sourceRef, {
      forceTag: currentForceTag,
      forceName: normalizeText(observation.forceName),
    })] : [],
    aircraftHistory: observation.aircraft ? [emptyHistoryEntry(normalizeText(observation.aircraft), observedAtUtc, observation.sourceRef)] : [],
    aliases: normalizeStringArray(observation.aliases),
    notes: [],
    analystNotes: [],
    attachments: [],
    objectLinkedNotes: [],
    mergeHistory: [],
    splitHistory: [],
    linkedIncidentIds: [],
    linkedBaseIds: normalizeText(observation.baseId) ? [normalizeText(observation.baseId)] : [],
    linkedPatrolIds: [],
    linkedPeopleIds: [],
    analytics: {
      hitCount: 0,
      disabledCount: 0,
      destroyedCount: 0,
      ejectedCount: 0,
      rescuedCount: 0,
      capturedCount: 0,
      bombingCount: 0,
      baseCaptureCount: 0,
      baseRepairCount: 0,
      aircraftRepairCount: 0,
      rearmCount: 0,
      invalidatedActionCount: 0,
      dogfightCount: 0,
    },
    identity: {
      geoFsUserIds: normalizeText(observation.userId) ? [normalizeText(observation.userId)] : [],
      acidIds: normalizeText(observation.acid) ? [normalizeText(observation.acid)] : [],
      memberIds: normalizeText(observation.memberId) ? [normalizeText(observation.memberId)] : [],
      accountIds: normalizeStringArray(observation.accountIds),
      alternativeIds: normalizeStringArray(observation.alternativeIds),
      discordUserIds: normalizeStringArray(observation.discordUserId ? [observation.discordUserId] : []),
      discordLinks: normalizeStringArray(observation.discordLinks),
      discordDisplayName: normalizeText(observation.discordDisplayName),
    },
    provenance: observation.sourceRef ? [observation.sourceRef] : [],
    mergedIntoPersonId: "",
  };
}

function appendPersonEvent(event) {
  appendJsonl(PEOPLE_EVENT_PATH, {
    eventId: `ppl_${crypto.randomBytes(6).toString("hex")}`,
    ts: nowIso(),
    ...event,
  });
}

function updateAnalyticsFromIncident(person, incident) {
  const next = { ...(person.analytics || {}) };
  const type = normalizeLookup(incident.type);
  if (type === "damage_state") {
    const action = normalizeLookup(incident.claimedAction);
    if (action.includes("hit")) next.hitCount = Number(next.hitCount || 0) + 1;
    if (action.includes("disabled")) next.disabledCount = Number(next.disabledCount || 0) + 1;
    if (action.includes("destroyed")) next.destroyedCount = Number(next.destroyedCount || 0) + 1;
    if (action.includes("ejected")) next.ejectedCount = Number(next.ejectedCount || 0) + 1;
    if (action.includes("rescued")) next.rescuedCount = Number(next.rescuedCount || 0) + 1;
    if (action.includes("captured")) next.capturedCount = Number(next.capturedCount || 0) + 1;
  }
  if (type === "bombing") next.bombingCount = Number(next.bombingCount || 0) + 1;
  if (type === "base_capture") next.baseCaptureCount = Number(next.baseCaptureCount || 0) + 1;
  if (type === "base_repair") next.baseRepairCount = Number(next.baseRepairCount || 0) + 1;
  if (type === "aircraft_repair") next.aircraftRepairCount = Number(next.aircraftRepairCount || 0) + 1;
  if (type === "rearm") next.rearmCount = Number(next.rearmCount || 0) + 1;
  if (normalizeLookup(incident.status) === "manually-invalidated" || normalizeLookup(incident.result) === "invalidated") {
    next.invalidatedActionCount = Number(next.invalidatedActionCount || 0) + 1;
  }
  return next;
}

export function resolvePersonAttribution({ userId = "", acid = "", callsign = "" } = {}) {
  const people = listPeople();
  const normalizedUserId = normalizeLookup(userId);
  const normalizedAcid = normalizeLookup(acid);
  const normalizedCallsign = normalizeLookup(callsign);
  const fromUserId = people.find((person) => toArray(person.identity?.geoFsUserIds).some((value) => normalizeLookup(value) === normalizedUserId)) || null;
  if (fromUserId) return { person: fromUserId, source: "userId" };
  const fromAcid = people.find((person) => toArray(person.identity?.acidIds).some((value) => normalizeLookup(value) === normalizedAcid)) || null;
  if (fromAcid) return { person: fromAcid, source: "acid" };
  const fromCallsign = people.find((person) => {
    return normalizeLookup(person.currentCallsign) === normalizedCallsign
      || toArray(person.callsignHistory).some((entry) => normalizeLookup(entry?.value) === normalizedCallsign);
  }) || null;
  if (fromCallsign) return { person: fromCallsign, source: "callsign" };
  return { person: null, source: "" };
}

export function resolveForceAttribution({ userId = "", acid = "", callsign = "" } = {}) {
  const { person, source } = resolvePersonAttribution({ userId, acid, callsign });
  const fallbackTag = parseTagsFromCallsign(callsign).find(Boolean) || "";
  return {
    person,
    source: person ? source : (fallbackTag ? "callsign-tag" : ""),
    forceTag: normalizeTag(person?.currentForceTag || person?.lastSeenForceTag || fallbackTag),
    forceName: normalizeText(person?.currentForceName || person?.lastSeenForceName || ""),
  };
}

export function listPeople() {
  ensurePeopleBootstrap();
  return readPeopleStore().people.filter((person) => !person.mergedIntoPersonId);
}

export function ensurePersonRecord(observation = {}) {
  const store = readPeopleStore();
  let person = findPersonMatch(store.people, observation);
  let created = false;

  if (!person) {
    person = createEmptyPerson(observation);
    store.people.push(person);
    created = true;
  }

  const observedAtUtc = observation.observedAtUtc || nowIso();
  const sourceRef = observation.sourceRef || null;
  let changed = false;

  function assign(field, value) {
    if (value === undefined) return;
    if (JSON.stringify(person[field]) === JSON.stringify(value)) return;
    person[field] = value;
    changed = true;
  }

  if (normalizeText(observation.memberId) && !person.memberId) assign("memberId", normalizeText(observation.memberId));
  if (normalizeText(observation.callsign)) {
    if (normalizeText(person.currentCallsign) !== normalizeText(observation.callsign)) {
      person.currentCallsign = normalizeText(observation.callsign);
      changed = true;
    }
    const nextCallsignHistory = ensureUniqueHistory(person.callsignHistory, observation.callsign, observedAtUtc, sourceRef);
    if (nextCallsignHistory.length !== toArray(person.callsignHistory).length) {
      person.callsignHistory = nextCallsignHistory;
      changed = true;
    }
    let tagHistory = toArray(person.tagHistory);
    for (const tag of parseTagsFromCallsign(observation.callsign)) {
      const nextTagHistory = ensureUniqueHistory(tagHistory, tag, observedAtUtc, sourceRef);
      if (nextTagHistory.length !== tagHistory.length) {
        tagHistory = nextTagHistory;
        changed = true;
      }
    }
    person.tagHistory = tagHistory;
  }

  if (normalizeText(observation.displayName) && normalizeText(person.displayName) !== normalizeText(observation.displayName)) {
    person.displayName = normalizeText(observation.displayName);
    changed = true;
  }
  if (normalizeText(observation.actualName) && normalizeText(person.actualName) !== normalizeText(observation.actualName)) {
    person.actualName = normalizeText(observation.actualName);
    changed = true;
  }
  if (normalizeText(observation.referredName) && normalizeText(person.referredName) !== normalizeText(observation.referredName)) {
    person.referredName = normalizeText(observation.referredName);
    changed = true;
  }
  if (normalizeText(observation.nickname) && normalizeText(person.nickname) !== normalizeText(observation.nickname)) {
    person.nickname = normalizeText(observation.nickname);
    changed = true;
  }

  if (normalizeTag(observation.forceTag) || normalizeText(observation.forceName)) {
    if (normalizeTag(person.currentForceTag) !== normalizeTag(observation.forceTag)) {
      person.currentForceTag = normalizeTag(observation.forceTag);
      changed = true;
    }
    if (normalizeText(person.currentForceName) !== normalizeText(observation.forceName)) {
      person.currentForceName = normalizeText(observation.forceName);
      changed = true;
    }
    person.lastSeenForceTag = normalizeTag(observation.forceTag) || person.lastSeenForceTag || "";
    person.lastSeenForceName = normalizeText(observation.forceName) || person.lastSeenForceName || "";
    const nextForceHistory = ensureUniqueHistory(
      person.forceHistory,
      normalizeTag(observation.forceTag) || normalizeText(observation.forceName),
      observedAtUtc,
      sourceRef,
      { forceTag: normalizeTag(observation.forceTag), forceName: normalizeText(observation.forceName) },
    );
    if (nextForceHistory.length !== toArray(person.forceHistory).length) {
      person.forceHistory = nextForceHistory;
      changed = true;
    }
  }

  if (normalizeText(observation.aircraft)) {
    if (normalizeText(person.currentAircraft) !== normalizeText(observation.aircraft)) {
      person.currentAircraft = normalizeText(observation.aircraft);
      changed = true;
    }
    const nextAircraftHistory = ensureUniqueHistory(person.aircraftHistory, observation.aircraft, observedAtUtc, sourceRef);
    if (nextAircraftHistory.length !== toArray(person.aircraftHistory).length) {
      person.aircraftHistory = nextAircraftHistory;
      changed = true;
    }
  }

  const nextGeoFs = ensureUniqueIdentityValue(person.identity?.geoFsUserIds, observation.userId);
  if (nextGeoFs.length !== toArray(person.identity?.geoFsUserIds).length) {
    person.identity = { ...(person.identity || {}), geoFsUserIds: nextGeoFs };
    changed = true;
  }
  const nextMemberIds = ensureUniqueIdentityValue(person.identity?.memberIds, observation.memberId);
  if (nextMemberIds.length !== toArray(person.identity?.memberIds).length) {
    person.identity = { ...(person.identity || {}), memberIds: nextMemberIds };
    changed = true;
  }
  const nextAcids = ensureUniqueIdentityValue(person.identity?.acidIds, observation.acid);
  if (nextAcids.length !== toArray(person.identity?.acidIds).length) {
    person.identity = { ...(person.identity || {}), acidIds: nextAcids };
    changed = true;
  }
  const nextDiscordLinks = ensureUniqueIdentityValue(person.identity?.discordLinks, observation.discordLinks);
  if (nextDiscordLinks.length !== toArray(person.identity?.discordLinks).length) {
    person.identity = { ...(person.identity || {}), discordLinks: nextDiscordLinks };
    changed = true;
  }
  if (normalizeText(observation.discordDisplayName) && normalizeText(person.identity?.discordDisplayName) !== normalizeText(observation.discordDisplayName)) {
    person.identity = { ...(person.identity || {}), discordDisplayName: normalizeText(observation.discordDisplayName) };
    changed = true;
  }

  const sourceKey = observation.sourceRef ? JSON.stringify(observation.sourceRef) : "";
  if (sourceKey && !toArray(person.provenance).some((item) => JSON.stringify(item) === sourceKey)) {
    person.provenance = [...toArray(person.provenance), observation.sourceRef];
    changed = true;
  }

  if (normalizeText(observation.baseId)) {
    const nextBaseIds = ensureUniqueLink(person.linkedBaseIds, observation.baseId);
    if (nextBaseIds.length !== toArray(person.linkedBaseIds).length) {
      person.linkedBaseIds = nextBaseIds;
      changed = true;
    }
  }

  if (observation.callsign || observation.message) {
    const sightings = toArray(person.sightings);
    const nextSighting = {
      label: normalizeText(observation.callsign) || normalizeText(observation.displayName) || "unknown",
      observedAtUtc,
      sourceRef,
      aircraft: normalizeText(observation.aircraft),
      forceTag: normalizeTag(observation.forceTag),
      forceName: normalizeText(observation.forceName),
      lat: Number.isFinite(Number(observation.lat)) ? Number(observation.lat) : null,
      lon: Number.isFinite(Number(observation.lon)) ? Number(observation.lon) : null,
      message: normalizeText(observation.message),
      baseId: normalizeText(observation.baseId),
    };
    const sightingKey = JSON.stringify(nextSighting);
    if (!sightings.some((item) => JSON.stringify(item) === sightingKey)) {
      person.sightings = [...sightings.slice(-59), nextSighting];
      person.sightingCount = Number(person.sightingCount || 0) + 1;
      changed = true;
    }
    if (person.lastSeenAtUtc !== observedAtUtc) {
      person.lastSeenAtUtc = observedAtUtc;
      changed = true;
    }
  }

  if (created || changed) {
    person.updatedAtUtc = nowIso();
    writePeopleStore(store);
    if (changed || sourceRef) {
      appendPersonEvent({
        action: created ? "person_created" : "person_observed",
        personId: person.personId,
        sourceRef,
      });
    }
  }

  return person;
}

export function getPersonByRef(personRef) {
  ensurePeopleBootstrap();
  const byRef = buildIndex(readPeopleStore().people);
  return byRef.get(normalizeLookup(personRef)) || null;
}

function hydrateFromMember(member) {
  const profile = member.profile || {};
  const aliases = member.aliases || {};
  const identity = member.identity || {};
  const geofsIdentities = identity.geofsIdentities || {};
  const displayName = normalizeText(member.displayName || member.primaryName || profile.serverName || profile.name || aliases.serverName);
  const currentCallsign = normalizeText(profile.callsign || identity.callsignCurrent || aliases.callsign);
  const forceTag = parseTagsFromCallsign(currentCallsign).at(-1) || "LUFT";
  const forceName = forceTag === "LUFT" ? "Bundeswehr Luftwaffe" : "";
  const person = ensurePersonRecord({
    memberId: member.memberId,
    displayName,
    actualName: normalizeText(profile.name),
    referredName: normalizeText(profile.name || aliases.legacyName || aliases.serverName),
    nickname: normalizeText(aliases.legacyName),
    callsign: currentCallsign,
    forceTag,
    forceName,
    aircraft: "",
    observedAtUtc: member.updatedAtUtc || member.importedAtUtc || nowIso(),
    userId: normalizeText(aliases.geoFsUserId || geofsIdentities.currentUserId),
    discordLinks: [aliases.discordUsername, aliases.discordUserId].filter(Boolean),
    discordDisplayName: normalizeText(aliases.discordUsername),
    aliases: [aliases.serverName, aliases.legacyName, displayName].filter(Boolean),
    sourceRef: {
      type: "personnel",
      memberId: member.memberId,
    },
    confidenceLabel: "confirmed",
  });

  const store = readPeopleStore();
  let changed = false;
  let target = store.people.find((row) => row.personId === person.personId);
  if (!target) {
    target = { ...person };
    store.people.push(target);
    changed = true;
  }
  for (const historicalCallsign of [
    identity.callsignCurrent,
    ...(Array.isArray(identity.callsignHistory) ? identity.callsignHistory : []),
    ...(Array.isArray(geofsIdentities.callsigns) ? geofsIdentities.callsigns : []),
    aliases.callsign,
  ]) {
    const next = ensureUniqueHistory(target.callsignHistory, historicalCallsign, member.importedAtUtc || nowIso(), { type: "personnel" });
    if (next.length !== toArray(target.callsignHistory).length) {
      target.callsignHistory = next;
      changed = true;
    }
  }
  for (const userId of [
    aliases.geoFsUserId,
    geofsIdentities.currentUserId,
    ...(Array.isArray(geofsIdentities.userIds) ? geofsIdentities.userIds : []),
  ]) {
    const next = ensureUniqueIdentityValue(target.identity?.geoFsUserIds, userId);
    if (next.length !== toArray(target.identity?.geoFsUserIds).length) {
      target.identity = { ...(target.identity || {}), geoFsUserIds: next };
      changed = true;
    }
  }
  const nextMemberIds = ensureUniqueIdentityValue(target.identity?.memberIds, member.memberId);
  if (nextMemberIds.length !== toArray(target.identity?.memberIds).length) {
    target.identity = { ...(target.identity || {}), memberIds: nextMemberIds };
    changed = true;
  }
  target.memberId = target.memberId || member.memberId;
  target.displayName = displayName || target.displayName;
  target.actualName = normalizeText(profile.name) || target.actualName;
  target.currentForceTag = target.currentForceTag || forceTag;
  target.currentForceName = target.currentForceName || forceName;
  target.confidenceLabel = "confirmed";
  if (changed) {
    target.updatedAtUtc = nowIso();
    writePeopleStore(store);
  }
  return target;
}

function attachPatrolHistory(person) {
  const patrols = listPatrols().filter((row) => {
    if (normalizeText(row.memberId) && normalizeText(row.memberId) === normalizeText(person.memberId)) return true;
    const personCallsigns = new Set((person.callsignHistory || []).map((item) => normalizeLookup(item?.value)));
    return personCallsigns.has(normalizeLookup(row.memberNameSnapshot)) || personCallsigns.has(normalizeLookup(row.participantNameSnapshot));
  });
  if (!patrols.length) return;
  const store = readPeopleStore();
  let changed = false;
  let target = store.people.find((row) => row.personId === person.personId);
  if (!target) {
    target = { ...person };
    store.people.push(target);
    changed = true;
  }
  for (const patrol of patrols) {
    const nextPatrolIds = ensureUniqueLink(target.linkedPatrolIds, patrol.patrolId);
    if (nextPatrolIds.length !== toArray(target.linkedPatrolIds).length) {
      target.linkedPatrolIds = nextPatrolIds;
      changed = true;
    }
  }
  if (changed) {
    target.updatedAtUtc = nowIso();
    writePeopleStore(store);
  }
}

export function ensurePeopleBootstrap() {
  const store = readPeopleStore();
  if (Number(store.bootstrapVersion || 0) >= 5) return store;

  for (const member of listMembers()) {
    const person = hydrateFromMember(member);
    attachPatrolHistory(person);
  }

  for (const row of listMonitoringPlayers()) {
    ensurePersonRecord({
      callsign: normalizeText(row.cs || row.callsign),
      displayName: normalizeText(row.cs || row.callsign),
      userId: normalizeText(row.id || row.userId),
      acid: normalizeText(row.acid),
      aircraft: normalizeText(row.aircraft),
      observedAtUtc: row.updatedAtUtc || row.lastSeenUtc || nowIso(),
      lat: row.lat ?? row.co?.[0],
      lon: row.lon ?? row.co?.[1],
      sourceRef: {
        type: "monitoring",
        userId: normalizeText(row.id || row.userId),
      },
    });
  }

  for (const row of listRecentChatRows()) {
    ensurePersonRecord({
      callsign: normalizeText(row.callsign),
      displayName: normalizeText(row.callsign),
      userId: normalizeText(row.userId),
      acid: normalizeText(row.acid),
      aircraft: normalizeText(row.aircraft),
      observedAtUtc: row.ts || nowIso(),
      lat: row.lat,
      lon: row.lon,
      message: row.message,
      sourceRef: {
        type: "chat",
        ts: row.ts,
        userId: row.userId,
      },
    });
  }

  const next = readPeopleStore();
  const byMemberId = new Map();
  for (const person of next.people) {
    if (normalizeText(person.memberId)) byMemberId.set(normalizeText(person.memberId), person);
  }
  for (const person of next.people) {
    const retained = [];
    for (const ref of toArray(person.provenance)) {
      if (ref?.type !== "personnel" || !normalizeText(ref.memberId) || normalizeText(ref.memberId) === normalizeText(person.memberId)) {
        retained.push(ref);
        continue;
      }
      const target = byMemberId.get(normalizeText(ref.memberId));
      if (target) {
        const exists = toArray(target.provenance).some((item) => JSON.stringify(item) === JSON.stringify(ref));
        if (!exists) target.provenance = [...toArray(target.provenance), ref];
      } else {
        retained.push(ref);
      }
    }
    person.provenance = retained;
  }
  next.bootstrapVersion = 5;
  writePeopleStore(next);
  return readPeopleStore();
}

export function linkIncidentToPeople(incident) {
  if (!incident) return [];
  const linked = [];
  const people = toArray(incident.involvedPeople);
  for (const personInfo of people) {
    const person = ensurePersonRecord({
      personId: personInfo.personId,
      memberId: personInfo.memberId,
      callsign: personInfo.callsign,
      displayName: personInfo.displayName,
      forceTag: personInfo.forceTag,
      forceName: personInfo.forceName,
      aircraft: personInfo.aircraft,
      observedAtUtc: incident.occurredAtUtc || incident.createdAtUtc,
      sourceRef: {
        type: "incident",
        incidentId: incident.incidentId,
      },
    });
    const store = readPeopleStore();
    const target = store.people.find((row) => row.personId === person.personId);
    if (target) {
      const nextIncidentIds = ensureUniqueLink(target.linkedIncidentIds, incident.incidentId);
      const nextBaseIds = ensureUniqueLink(target.linkedBaseIds, incident.baseId || incident.targetBaseId);
      if (
        nextIncidentIds.length !== toArray(target.linkedIncidentIds).length ||
        nextBaseIds.length !== toArray(target.linkedBaseIds).length
      ) {
        target.linkedIncidentIds = nextIncidentIds;
        target.linkedBaseIds = nextBaseIds;
        target.updatedAtUtc = nowIso();
        writePeopleStore(store);
      }
      linked.push(target);
    }
  }
  return linked;
}

export function mutatePersonRecord({ session, personRef, patch, reason }) {
  if (!normalizeText(reason)) throw new Error("Reason is required.");
  const store = readPeopleStore();
  const person = getPersonByRef(personRef);
  if (!person) throw new Error("Person not found.");
  const target = store.people.find((row) => row.personId === person.personId);
  const previous = structuredClone(target);
  const next = structuredClone(target);

  if (patch.currentCallsign !== undefined) {
    const value = normalizeText(patch.currentCallsign);
    next.currentCallsign = value;
    next.callsignHistory = ensureUniqueHistory(next.callsignHistory, value, nowIso(), { type: "manual" });
  }
  if (patch.displayName !== undefined) next.displayName = normalizeText(patch.displayName) || next.displayName;
  if (patch.actualName !== undefined) next.actualName = normalizeText(patch.actualName);
  if (patch.referredName !== undefined) next.referredName = normalizeText(patch.referredName);
  if (patch.nickname !== undefined) next.nickname = normalizeText(patch.nickname);
  if (patch.currentForceTag !== undefined) next.currentForceTag = normalizeTag(patch.currentForceTag);
  if (patch.currentForceName !== undefined) next.currentForceName = normalizeText(patch.currentForceName);
  if (patch.currentStatus !== undefined) next.currentStatus = normalizeText(patch.currentStatus);
  if (patch.currentAircraft !== undefined) next.currentAircraft = normalizeText(patch.currentAircraft);
  if (patch.uncertaintyNotes !== undefined) next.uncertaintyNotes = normalizeText(patch.uncertaintyNotes);
  if (patch.confidenceLabel !== undefined) next.confidenceLabel = normalizeText(patch.confidenceLabel);
  if (patch.aliases !== undefined) next.aliases = normalizeStringArray(patch.aliases);
  if (patch.discordLinks !== undefined) {
    next.identity = { ...(next.identity || {}), discordLinks: normalizeStringArray(patch.discordLinks) };
  }
  if (patch.discordDisplayName !== undefined) {
    next.identity = { ...(next.identity || {}), discordDisplayName: normalizeText(patch.discordDisplayName) };
  }
  if (patch.note !== undefined && normalizeText(patch.note)) {
    next.analystNotes = [
      ...toArray(next.analystNotes),
      {
        note: normalizeText(patch.note),
        createdAtUtc: nowIso(),
        actorUsername: session.identity.username,
      },
    ];
  }

  const changedFields = [
    "currentCallsign",
    "callsignHistory",
    "displayName",
    "actualName",
    "referredName",
    "nickname",
    "currentForceTag",
    "currentForceName",
    "currentStatus",
    "currentAircraft",
    "uncertaintyNotes",
    "confidenceLabel",
    "aliases",
    "identity",
    "analystNotes",
  ].filter((field) => JSON.stringify(previous?.[field] ?? null) !== JSON.stringify(next?.[field] ?? null));
  if (!changedFields.length) {
    return {
      noOp: true,
      previous,
      next: previous,
    };
  }

  next.updatedAtUtc = nowIso();
  Object.assign(target, next);
  writePeopleStore(store);
  appendPersonEvent({
    action: "person_updated",
    personId: target.personId,
    actorUsername: session.identity.username,
    reason,
    patch,
  });
  const auditEvent = appendSiteAudit({
    category: "people",
    action: "update_person_record",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: target.personId,
    targetLabel: deriveShortName(target),
    reason,
    before: previous,
    after: target,
  });
  return { previous, next: target, auditEvent };
}

export function mergePeopleRecords({ session, sourcePersonRef, targetPersonRef, reason }) {
  if (!normalizeText(reason)) throw new Error("Reason is required.");
  const store = readPeopleStore();
  const source = getPersonByRef(sourcePersonRef);
  const target = getPersonByRef(targetPersonRef);
  if (!source || !target) throw new Error("Source or target person not found.");
  if (source.personId === target.personId) throw new Error("Cannot merge a person into itself.");
  const sourceRow = store.people.find((row) => row.personId === source.personId);
  const targetRow = store.people.find((row) => row.personId === target.personId);
  const previousSource = structuredClone(sourceRow);
  const previousTarget = structuredClone(targetRow);

  for (const field of ["callsignHistory", "tagHistory", "forceHistory", "aircraftHistory", "sightings"]) {
    targetRow[field] = [...toArray(targetRow[field]), ...toArray(sourceRow[field])];
  }
  for (const field of ["linkedIncidentIds", "linkedBaseIds", "linkedPatrolIds", "linkedPeopleIds", "aliases"]) {
    for (const value of toArray(sourceRow[field])) {
      targetRow[field] = ensureUniqueLink(targetRow[field], value);
    }
  }
  for (const field of ["geoFsUserIds", "acidIds", "accountIds", "alternativeIds", "discordUserIds", "discordLinks"]) {
    for (const value of toArray(sourceRow.identity?.[field])) {
      targetRow.identity = {
        ...(targetRow.identity || {}),
        [field]: ensureUniqueIdentityValue(targetRow.identity?.[field], value),
      };
    }
  }
  targetRow.mergeHistory = [
    ...toArray(targetRow.mergeHistory),
    {
      mergedPersonId: sourceRow.personId,
      mergedAtUtc: nowIso(),
      reason,
      actorUsername: session.identity.username,
      snapshot: previousSource,
    },
  ];
  targetRow.updatedAtUtc = nowIso();

  sourceRow.mergedIntoPersonId = targetRow.personId;
  sourceRow.updatedAtUtc = nowIso();
  sourceRow.mergeHistory = [
    ...toArray(sourceRow.mergeHistory),
    {
      mergedIntoPersonId: targetRow.personId,
      mergedAtUtc: nowIso(),
      reason,
      actorUsername: session.identity.username,
    },
  ];

  writePeopleStore(store);
  appendPersonEvent({
    action: "person_merged",
    sourcePersonId: sourceRow.personId,
    targetPersonId: targetRow.personId,
    actorUsername: session.identity.username,
    reason,
  });
  appendSiteAudit({
    category: "people",
    action: "merge_person_records",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: targetRow.personId,
    targetLabel: deriveShortName(targetRow),
    reason,
    before: { source: previousSource, target: previousTarget },
    after: { source: sourceRow, target: targetRow },
  });
  return { source: sourceRow, target: targetRow };
}

export function splitPersonRecord({ session, personRef, callsign, reason }) {
  if (!normalizeText(reason)) throw new Error("Reason is required.");
  const store = readPeopleStore();
  const person = getPersonByRef(personRef);
  if (!person) throw new Error("Person not found.");
  const target = store.people.find((row) => row.personId === person.personId);
  const splitCallsign = normalizeText(callsign);
  if (!splitCallsign) throw new Error("Callsign is required for split.");
  if (!toArray(target.callsignHistory).some((item) => normalizeLookup(item?.value) === normalizeLookup(splitCallsign))) {
    throw new Error("Callsign is not in the dossier history.");
  }
  const nextPerson = createEmptyPerson({
    callsign: splitCallsign,
    displayName: splitCallsign,
    forceTag: target.currentForceTag,
    forceName: target.currentForceName,
    observedAtUtc: nowIso(),
    sourceRef: { type: "manual_split", fromPersonId: target.personId },
  });
  nextPerson.splitHistory = [
    {
      splitFromPersonId: target.personId,
      splitAtUtc: nowIso(),
      reason,
      actorUsername: session.identity.username,
    },
  ];
  target.splitHistory = [
    ...toArray(target.splitHistory),
    {
      splitOutPersonId: nextPerson.personId,
      splitAtUtc: nowIso(),
      reason,
      actorUsername: session.identity.username,
      callsign: splitCallsign,
    },
  ];
  store.people.push(nextPerson);
  writePeopleStore(store);
  appendPersonEvent({
    action: "person_split",
    personId: target.personId,
    newPersonId: nextPerson.personId,
    actorUsername: session.identity.username,
    reason,
    callsign: splitCallsign,
  });
  appendSiteAudit({
    category: "people",
    action: "split_person_record",
    actorUsername: session.identity.username,
    actorMemberId: session.member?.memberId || "",
    targetId: target.personId,
    targetLabel: deriveShortName(target),
    reason,
    after: { source: target, split: nextPerson },
  });
  return { source: target, split: nextPerson };
}

export function getPeopleEvents() {
  return readJsonl(PEOPLE_EVENT_PATH).reverse();
}
