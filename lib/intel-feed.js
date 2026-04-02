import { remoteSnapshot } from "./backend-client.js";
import { isRemoteRuntime } from "./config.js";
import { ensureValidationIngestion, getValidationSummary } from "./validation-store.js";
import { listPeople } from "./people-store.js";
import { getFileModifiedAtUtc, getRuntimeInfo, readJson, readJsonl } from "./repo-store.js";
import { createRuntimeStatus } from "./runtime-status.js";
import { canonicalizeCountryName, createCountryAliasMap, normalizeCountryLookup } from "./territory-normalization.js";

function normalizeTag(value) {
  return String(value || "").trim().toUpperCase();
}

function normalizeLookup(value) {
  return String(value || "").trim().toLowerCase();
}

function isTruthyFlag(value) {
  return ["1", "1.0", "true", "yes"].includes(normalizeLookup(value));
}

function parseTagsFromCallsign(callsign) {
  const text = String(callsign || "").toUpperCase();
  const tags = [];
  for (const match of text.matchAll(/\[([A-Z0-9-]{1,16})\]/g)) tags.push(match[1]);
  for (const match of text.matchAll(/\(([A-Z0-9-]{1,16})\)/g)) tags.push(match[1]);
  return Array.from(new Set(tags));
}

function isLikelyValidCallsign(callsign) {
  const text = String(callsign || "").trim();
  if (!text) return false;
  if (/^LUFT[_ -]?BOT$/i.test(text)) return false;
  if (/BOT/i.test(text)) return false;
  if (text.length < 2 || text.length > 40) return false;
  return /^[A-Za-z0-9 _.\-()[\]#]+$/.test(text);
}

function buildForceMaps() {
  const registry = readJson("data/operations/force-registry.json", []);
  const colors = readJson("data/operations/force-colors.json", {});
  const byTag = new Map();
  const byLookup = new Map();

  for (const row of Array.isArray(registry) ? registry : []) {
    const entry = {
      forceId: String(row.forceId || "").trim(),
      force: String(row.force || "").trim(),
      tag: normalizeTag(row.tag),
      ownerStatus: String(row.ownerStatus || "").trim(),
      notes: String(row.notes || "").trim(),
      color: colors[row.tag] || colors[row.force] || "#8b949e",
      aliases: Array.isArray(row.aliases) ? row.aliases.map((item) => String(item || "").trim()).filter(Boolean) : [],
    };
    if (entry.tag) byTag.set(entry.tag, entry);
    for (const key of [entry.forceId, entry.force, entry.tag, ...entry.aliases]) {
      const lookup = normalizeLookup(key);
      if (lookup) byLookup.set(lookup, entry);
    }
  }

  return { registry: Array.from(byTag.values()), colors, byTag, byLookup };
}

function resolveForce(forceMaps, value) {
  const tag = normalizeTag(value);
  return (
    forceMaps.byTag.get(tag) ||
    forceMaps.byLookup.get(normalizeLookup(value)) ||
    null
  );
}

function buildPersonnelMaps() {
  const members = readJson("data/personnel/members.json", []);
  const byGeoFsUserId = new Map();
  const byCallsign = new Map();
  const byName = new Map();

  for (const row of Array.isArray(members) ? members : []) {
    const memberId = String(row.memberId || "").trim();
    const profile = row.profile || {};
    const forceProfile = row.forceProfile || {};
    const identity = row.identity || {};
    const geofs = identity.geofsIdentities || {};
    const raw = row.rawSnapshots?.rawRow || {};
    const infringements = String(raw["infringement(s)"] || "").trim();
    const dueForPromotion = String(row.adminMetadata?.dueForPromotion || profile.dueForPromotion || raw["Due for promotion?"] || "").trim();
    const entry = {
      memberId,
      displayName: String(row.displayName || row.primaryName || profile.serverName || profile.name || "").trim(),
      name: String(profile.name || "").trim(),
      rank: String(profile.rank || "").trim(),
      squadron: String(forceProfile.squadronName || forceProfile.squadron || "").trim(),
      specialty: String(forceProfile.specialty || "").trim(),
      callsign: String(profile.callsign || identity.callsignCurrent || "").trim(),
      patrolsTotal: Number(profile.patrolsTotalSnapshot || row.activitySummary?.patrolsTotalSnapshot || raw["patrols (total)"] || 0),
      patrolsMonth: Number(profile.patrolsMonthSnapshot || row.activitySummary?.patrolsMonthSnapshot || raw["patrols this month"] || 0),
      inForce: isTruthyFlag(forceProfile.inForce || profile.inForce || raw["in force?"]),
      onLeave: isTruthyFlag(forceProfile.leaveStatus || profile.leaveOfAbsence || raw["Leave of absence?"]),
      onHours: isTruthyFlag(raw["On Hours"]),
      dueForPromotion,
      infringements,
      training: String(row.trainingSnapshot?.raw || raw.training || "").trim(),
      certs: String(row.certsSnapshot || raw.Certs || "").trim(),
      username: String(raw.username || row.aliases?.discordUsername || "").trim(),
      geoFsUserId: String(geofs.currentUserId || row.aliases?.geoFsUserId || "").trim(),
      callsignHistory: Array.from(new Set([
        String(identity.callsignCurrent || "").trim(),
        ...((Array.isArray(identity.callsignHistory) ? identity.callsignHistory : []).map((item) => String(item || "").trim())),
        ...((Array.isArray(geofs.callsigns) ? geofs.callsigns : []).map((item) => String(item || "").trim())),
        String(profile.callsign || "").trim(),
      ].filter(Boolean))),
    };

    for (const key of [entry.geoFsUserId, ...((Array.isArray(geofs.userIds) ? geofs.userIds : []).map((item) => String(item || "").trim()))]) {
      if (key) byGeoFsUserId.set(key, entry);
    }
    for (const key of entry.callsignHistory) {
      const lookup = normalizeLookup(key);
      if (lookup) byCallsign.set(lookup, entry);
    }
    for (const key of [
      entry.displayName,
      entry.name,
      entry.username,
      row.aliases?.legacyName,
      row.aliases?.serverName,
    ]) {
      const lookup = normalizeLookup(key);
      if (lookup) byName.set(lookup, entry);
    }
  }

  return {
    members: Array.from(byName.values()).length ? members : [],
    byGeoFsUserId,
    byCallsign,
    byName,
  };
}

function createEmptyPersonnelMaps() {
  return {
    members: [],
    byGeoFsUserId: new Map(),
    byCallsign: new Map(),
    byName: new Map(),
  };
}

function matchMember(personnelMaps, row) {
  const callsign = String(row.cs || row.callsign || "").trim();
  const userId = String(row.id || row.userId || "").trim();
  return (
    personnelMaps.byGeoFsUserId.get(userId) ||
    personnelMaps.byCallsign.get(normalizeLookup(callsign)) ||
    personnelMaps.byName.get(normalizeLookup(callsign)) ||
    null
  );
}

function getPreferredLiveState() {
  const activeState = readJson("data/monitoring/active-state.json", {});
  if (Object.keys(activeState || {}).length) {
    return {
      rows: activeState,
      source: "monitoring/active-state.json",
    };
  }

  return {
    rows: readJson("data/monitoring/global-map-state.json", {}),
    source: "monitoring/global-map-state.json",
  };
}

const MAX_FUTURE_SKEW_MS = 30 * 1000;

function normalizeObservedTimestamp(raw, nowMs = Date.now()) {
  const parsedMs = raw ? new Date(raw).getTime() : NaN;
  if (!Number.isFinite(parsedMs)) return null;
  if (parsedMs > nowMs + MAX_FUTURE_SKEW_MS) {
    return {
      raw: new Date(nowMs).toISOString(),
      ms: nowMs,
    };
  }
  return {
    raw: new Date(parsedMs).toISOString(),
    ms: parsedMs,
  };
}

function getLiveStateUpdatedAt(rows) {
  const nowMs = Date.now();
  let latestMs = 0;
  let latestValue = null;

  for (const row of Object.values(rows || {})) {
    const raw = row?.updatedAtUtc || row?.lastSeenUtc || row?.lastUpdateUtc || null;
    const normalized = normalizeObservedTimestamp(raw, nowMs);
    if (normalized?.ms > latestMs) {
      latestMs = normalized.ms;
      latestValue = normalized.raw;
    }
  }

  return latestValue;
}

function buildLiveDelayWarning(updatedAtUtc) {
  const updatedMs = updatedAtUtc ? new Date(updatedAtUtc).getTime() : NaN;
  if (!Number.isFinite(updatedMs)) {
    return {
      message: "Live data may be delayed — last updated unknown.",
      minutesLate: null,
      updatedAtUtc: null,
    };
  }
  const diffMinutes = Math.floor((Date.now() - updatedMs) / 60000);
  if (diffMinutes <= 5) return null;
  return {
    message: `Live data may be delayed — last updated ${diffMinutes} minute${diffMinutes === 1 ? "" : "s"} ago.`,
    minutesLate: diffMinutes,
    updatedAtUtc,
  };
}

function parseUpdatedAtMs(row) {
  const raw = row.updatedAtUtc || row.lastSeenUtc || row.lastUpdateUtc || null;
  return normalizeObservedTimestamp(raw)?.ms || 0;
}

function buildPlayerIdentityKey(row, callsign) {
  const acid = String(row.acid || "").trim();
  if (acid) return `acid:${acid}`;
  const callsignKey = normalizeLookup(callsign);
  if (callsignKey) return `callsign:${callsignKey}`;
  const userId = String(row.id || row.userId || "").trim();
  if (userId) return `user:${userId}`;
  return "unknown";
}

function comparePlayerCandidates(next, current) {
  if ((next.updatedAtMs || 0) !== (current.updatedAtMs || 0)) {
    return (next.updatedAtMs || 0) - (current.updatedAtMs || 0);
  }
  if (Boolean(next.member) !== Boolean(current.member)) {
    return next.member ? 1 : -1;
  }
  if (Boolean(next.force) !== Boolean(current.force)) {
    return next.force ? 1 : -1;
  }
  const nextRichness = [next.userId, next.acid, next.aircraft].filter(Boolean).length;
  const currentRichness = [current.userId, current.acid, current.aircraft].filter(Boolean).length;
  if (nextRichness !== currentRichness) {
    return nextRichness - currentRichness;
  }
  return String(next.sourceKey).localeCompare(String(current.sourceKey));
}

export function reconcileVisiblePlayers(rows) {
  const bestByIdentity = new Map();

  for (const row of rows || []) {
    if (!row?.identityKey) continue;
    const current = bestByIdentity.get(row.identityKey);
    if (!current || comparePlayerCandidates(row, current) > 0) {
      bestByIdentity.set(row.identityKey, row);
    }
  }

  return Array.from(bestByIdentity.values());
}

function buildPlayers(forceMaps, personnelMaps, liveState) {
  const active = liveState?.rows || {};
  const idBook = readJson("data/monitoring/id-book.json", {});
  const candidates = [];

  for (const [key, row] of Object.entries(active || {})) {
    if (!row || typeof row !== "object") continue;
    if (row.status && String(row.status).toLowerCase() !== "online") continue;
    const callsign = String(row.cs || row.callsign || key || "").trim();
    if (!isLikelyValidCallsign(callsign)) continue;

    const lat = Number(row.lat ?? row.co?.[0]);
    const lon = Number(row.lon ?? row.co?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const tags = parseTagsFromCallsign(callsign);
    const idBookTag =
      idBook?.[`ID:${row.id || ""}`]?.tag ||
      idBook?.[`ACID:${row.acid || ""}`]?.tag ||
      idBook?.[`CS:${callsign.toUpperCase()}`]?.tag ||
      "";
    const force = tags.map((tag) => resolveForce(forceMaps, tag)).find(Boolean) || resolveForce(forceMaps, idBookTag);
    const forceTag = force?.tag || "";
    const observedAt = normalizeObservedTimestamp(row.updatedAtUtc || row.lastSeenUtc || row.lastUpdateUtc || null);
    const updatedAtUtc = observedAt?.raw || null;
    const member = matchMember(personnelMaps, row);
    candidates.push({
      sourceKey: String(key),
      identityKey: buildPlayerIdentityKey(row, callsign),
      updatedAtMs: parseUpdatedAtMs(row),
      acid: String(row.acid || "").trim(),
      userId: String(row.id || row.userId || "").trim(),
      callsign,
      aircraft: String(row.aircraft || "").trim(),
      lat,
      lon,
      altitudeFt: Number(row.alt || 0),
      heading: Number(row.hdg || 0),
      speed: Number(row.spd || 0),
      updatedAtUtc,
      freshnessMinutes: observedAt ? Math.max(0, Math.round((Date.now() - observedAt.ms) / 60000)) : null,
      forceTag,
      forceName: force?.force || "Unknown / unresolved",
      forceColor: force?.color || forceMaps.colors[forceTag] || "#8b949e",
      ownerStatus: force?.ownerStatus || "unknown",
      force,
      member: member ? {
        memberId: member.memberId,
        displayName: member.displayName,
        rank: member.rank,
        squadron: member.squadron,
        specialty: member.specialty,
        inForce: member.inForce,
        onLeave: member.onLeave,
        onHours: member.onHours,
        dueForPromotion: member.dueForPromotion,
        infringements: member.infringements,
      } : null,
    });
  }

  const players = reconcileVisiblePlayers(candidates).map((row) => ({
    key: row.identityKey,
    acid: row.acid,
    userId: row.userId,
    callsign: row.callsign,
    aircraft: row.aircraft,
    lat: row.lat,
    lon: row.lon,
    altitudeFt: row.altitudeFt,
    heading: row.heading,
    speed: row.speed,
    updatedAtUtc: row.updatedAtUtc,
    freshnessMinutes: row.freshnessMinutes,
    forceTag: row.forceTag,
    forceName: row.forceName,
    forceColor: row.forceColor,
    ownerStatus: row.ownerStatus,
    member: row.member,
  }));

  return players.sort((a, b) => a.forceTag.localeCompare(b.forceTag) || a.callsign.localeCompare(b.callsign));
}

function buildBases(forceMaps) {
  const rows = readJson("data/operations/base-state.json", []);
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const force = resolveForce(forceMaps, row.currentOwnerTag || row.currentOwnerForce);
    const forceTag = force?.tag || normalizeTag(row.currentOwnerTag);
    return {
      baseId: String(row.baseId || row.icao || "").trim(),
      icao: String(row.icao || "").trim(),
      name: String(row.name || "").trim(),
      country: String(row.country || "").trim(),
      lat: Number(row.lat),
      lon: Number(row.lon),
      runwayText: String(row.runwayText || row.runway || "").trim(),
      statusText: String(row.statusText || "").trim(),
      ownerStatus: String(row.ownerStatus || "").trim(),
      currentOwnerTag: forceTag,
      currentOwnerForce: force?.force || String(row.currentOwnerForce || "").trim(),
      color: force?.color || forceMaps.colors[forceTag] || "#8b949e",
      isBombed: Boolean(row.isBombed),
      fobExpiryUtc: row.fobExpiryUtc || null,
      geofsLink: String(row.geofsLink || "").trim(),
      updatedAtUtc: row.updatedAtUtc || null,
    };
  }).filter((row) => Number.isFinite(row.lat) && Number.isFinite(row.lon));
}

function buildChat(forceMaps, personnelMaps) {
  const rows = readJsonl("data/monitoring/chat.jsonl").slice(-120).reverse();
  return rows.map((row, index) => {
    const callsign = String(row.callsign || "").trim();
    const tags = parseTagsFromCallsign(callsign);
    const force = tags.map((tag) => resolveForce(forceMaps, tag)).find(Boolean) || null;
    const forceTag = force?.tag || "";
    const member = matchMember(personnelMaps, row);
    return {
      id: `${row.ts || "chat"}-${row.userId || "user"}-${index}`,
      ts: row.ts || null,
      userId: String(row.userId || "").trim(),
      acid: String(row.acid || "").trim(),
      callsign,
      message: String(row.message || "").trim(),
      aircraft: String(row.aircraft || "").trim(),
      lat: Number(row.lat),
      lon: Number(row.lon),
      forceTag,
      forceName: force?.force || "",
      forceColor: force?.color || (forceTag ? forceMaps.colors[forceTag] : "") || "#8b949e",
      memberName: member?.displayName || "",
    };
  });
}

function buildForceSummary(players, bases, forceMaps) {
  const summary = new Map();
  for (const force of forceMaps.registry) {
    summary.set(force.tag, {
      ...force,
      activePlayers: 0,
      bases: 0,
    });
  }

  for (const player of players) {
    if (!player.forceTag) continue;
    const current = summary.get(player.forceTag) || {
      tag: player.forceTag,
      force: player.forceName || player.forceTag,
      color: player.forceColor,
      ownerStatus: "",
      activePlayers: 0,
      bases: 0,
    };
    current.activePlayers += 1;
    summary.set(player.forceTag, current);
  }

  for (const base of bases) {
    if (!base.currentOwnerTag) continue;
    const current = summary.get(base.currentOwnerTag) || {
      tag: base.currentOwnerTag,
      force: base.currentOwnerForce || base.currentOwnerTag,
      color: base.color,
      ownerStatus: base.ownerStatus,
      activePlayers: 0,
      bases: 0,
    };
    current.bases += 1;
    summary.set(base.currentOwnerTag, current);
  }

  return Array.from(summary.values()).sort((a, b) => {
    return (b.activePlayers + b.bases) - (a.activePlayers + a.bases) || a.force.localeCompare(b.force);
  });
}

export function buildTerritories(forceMaps, bases) {
  const territoryState = readJson("data/operations/territory-state.json", {});
  const territoryOverrides = readJson("data/operations/territory-name-overrides.json", {});
  const countryAliases = createCountryAliasMap(territoryOverrides);
  const byCountry = new Map();
  const mapChart = readJson("data/imports/gmrp/mapchart-save.txt", {});

  function ensureCountryEntry(countryName) {
    const canonicalCountry = canonicalizeCountryName(countryName, countryAliases);
    const lookupKey = normalizeCountryLookup(canonicalCountry || countryName);
    const current = byCountry.get(lookupKey) || {
      country: canonicalCountry || String(countryName || "").trim(),
      canonicalCountry: canonicalCountry || String(countryName || "").trim(),
      aliases: new Set(),
      currentOwnerTag: "",
      currentOwnerForce: "",
      ownerStatus: "",
      color: "#8b949e",
      baseCount: 0,
      sources: new Set(),
      matchedSourceNames: new Set(),
    };
    if (countryName) current.aliases.add(String(countryName).trim());
    if (canonicalCountry) current.aliases.add(canonicalCountry);
    if (countryName) current.matchedSourceNames.add(String(countryName).trim());
    byCountry.set(lookupKey, current);
    return current;
  }

  for (const group of Object.values(mapChart?.groups || {})) {
    const label = String(group?.label || "").trim();
    const match = label.match(/^\[([^\]]+)\]\s*-\s*(.+)$/);
    const forceTag = match ? normalizeTag(match[1]) : "";
    const force = resolveForce(forceMaps, forceTag || label);
    for (const rawCountry of Array.isArray(group?.paths) ? group.paths : []) {
      const country = String(rawCountry || "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
      if (!country) continue;
      const current = ensureCountryEntry(country);
      current.currentOwnerTag = force?.tag || current.currentOwnerTag;
      current.currentOwnerForce = force?.force || current.currentOwnerForce;
      current.ownerStatus = force?.ownerStatus || current.ownerStatus;
      current.color = force?.color || current.color;
      current.sources.add("mapchart");
    }
  }

  for (const base of bases) {
    if (!base.country) continue;
    const current = ensureCountryEntry(base.country);
    if (!current.currentOwnerTag) current.currentOwnerTag = base.currentOwnerTag;
    if (!current.currentOwnerForce) current.currentOwnerForce = base.currentOwnerForce;
    if (!current.ownerStatus) current.ownerStatus = base.ownerStatus;
    if (!current.color || current.color === "#8b949e") current.color = base.color;
    current.baseCount += 1;
    current.sources.add("bases");
  }

  for (const row of Object.values(territoryState || {})) {
    const country = String(row?.country || "").trim();
    if (!country) continue;
    const force = resolveForce(forceMaps, row.forceTag || row.forceName);
    const current = ensureCountryEntry(country);
    current.currentOwnerTag = force?.tag || current.currentOwnerTag;
    current.currentOwnerForce = force?.force || current.currentOwnerForce;
    current.ownerStatus = String(row.ownerStatus || force?.ownerStatus || current.ownerStatus || "").trim();
    current.color = force?.color || current.color;
    current.sources.add("territory");
  }

  return {
    rows: Array.from(byCountry.values()).map((row) => ({
      country: row.country,
      canonicalCountry: row.canonicalCountry,
      currentOwnerTag: row.currentOwnerTag,
      currentOwnerForce: row.currentOwnerForce,
      ownerStatus: row.ownerStatus,
      color: row.color,
      baseCount: row.baseCount,
      sources: Array.from(row.sources),
      aliases: Array.from(row.aliases).sort((a, b) => a.localeCompare(b)),
      matchedSourceNames: Array.from(row.matchedSourceNames).sort((a, b) => a.localeCompare(b)),
    })).sort((a, b) => a.country.localeCompare(b.country)),
    nameOverrides: territoryOverrides,
  };
}

function buildPersonnelSummary(personnelMaps, players) {
  const source = Array.isArray(personnelMaps.members) ? personnelMaps.members : [];
  const roster = source.map((row) => {
    const raw = row.rawSnapshots?.rawRow || {};
    const dueForPromotion = String(row.adminMetadata?.dueForPromotion || row.profile?.dueForPromotion || raw["Due for promotion?"] || "").trim();
    return {
      memberId: String(row.memberId || "").trim(),
      displayName: String(row.displayName || row.primaryName || row.profile?.serverName || row.profile?.name || "").trim(),
      rank: String(row.profile?.rank || "").trim(),
      squadron: String(row.forceProfile?.squadronName || row.forceProfile?.squadron || "").trim(),
      specialty: String(row.forceProfile?.specialty || "").trim(),
      timezone: String(row.forceProfile?.timezone || row.profile?.timezone || raw["Time zone (UTC±x)"] || "").trim(),
      callsign: String(row.profile?.callsign || row.identity?.callsignCurrent || "").trim(),
      inForce: isTruthyFlag(row.forceProfile?.inForce || row.profile?.inForce || raw["in force?"]),
      onLeave: isTruthyFlag(row.forceProfile?.leaveStatus || row.profile?.leaveOfAbsence || raw["Leave of absence?"]),
      onHours: isTruthyFlag(raw["On Hours"]),
      dueForPromotion,
      infringements: String(raw["infringement(s)"] || "").trim(),
      patrolsTotal: Number(row.profile?.patrolsTotalSnapshot || row.activitySummary?.patrolsTotalSnapshot || raw["patrols (total)"] || 0),
      patrolsMonth: Number(row.profile?.patrolsMonthSnapshot || row.activitySummary?.patrolsMonthSnapshot || raw["patrols this month"] || 0),
      training: String(row.trainingSnapshot?.raw || raw.training || "").trim(),
      certs: String(row.certsSnapshot || raw.Certs || "").trim(),
      isLive: false,
      liveCallsign: "",
      liveForceTag: "",
    };
  });

  const rosterById = new Map(roster.map((row) => [row.memberId, row]));
  for (const player of players) {
    const memberId = player.member?.memberId;
    if (!memberId || !rosterById.has(memberId)) continue;
    const current = rosterById.get(memberId);
    current.isLive = true;
    current.liveCallsign = player.callsign;
    current.liveForceTag = player.forceTag;
  }

  const promotionQueue = roster
    .filter((row) => row.dueForPromotion && normalizeLookup(row.dueForPromotion) !== "no")
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  const incidents = roster
    .filter((row) => row.infringements)
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  const liveRoster = roster
    .filter((row) => row.isLive)
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  return {
    summary: {
      total: roster.length,
      inForce: roster.filter((row) => row.inForce).length,
      onLeave: roster.filter((row) => row.onLeave).length,
      onHours: roster.filter((row) => row.onHours).length,
      promotionQueue: promotionQueue.length,
      incidents: incidents.length,
      liveLinked: liveRoster.length,
    },
    roster,
    promotionQueue,
    incidents,
    liveRoster,
  };
}

function createEmptyIntelSnapshot(runtimeStatus) {
  return {
    generatedAtUtc: new Date().toISOString(),
    runtimeStatus,
    live: {
      source: runtimeStatus.mode === "remote" ? "backend" : "local",
      sourceLabel: runtimeStatus.mode === "remote" ? "backend snapshot" : "local repo data",
      updatedAtUtc: null,
      refreshRecommendedMs: 5000,
    },
    summary: {
      playerCount: 0,
      baseCount: 0,
      forceCount: 0,
      chatCount: 0,
      liveLinkedMembers: 0,
      peopleCount: 0,
      incidentCount: 0,
    },
    players: [],
    bases: [],
    forces: [],
    chat: [],
    personnel: {
      summary: {
        total: 0,
        inForce: 0,
        onLeave: 0,
        onHours: 0,
        promotionQueue: 0,
        incidents: 0,
        liveLinked: 0,
      },
      roster: [],
      promotionQueue: [],
      incidents: [],
      liveRoster: [],
    },
    territories: {
      summary: {
        total: 0,
        luftControlled: 0,
        hostile: 0,
      },
      rows: [],
    },
    people: [],
    validation: {
      total: 0,
      pending: 0,
      autoValidated: 0,
      disputed: 0,
      weakEvidence: 0,
    },
  };
}

function attachRuntimeStatus(snapshot, runtimeStatus) {
  return {
    ...snapshot,
    runtimeStatus,
  };
}

function getLocalIntelSnapshot({ includeSensitive = true } = {}) {
  if (includeSensitive) ensureValidationIngestion();
  const forceMaps = buildForceMaps();
  const personnelMaps = includeSensitive ? buildPersonnelMaps() : createEmptyPersonnelMaps();
  const liveState = getPreferredLiveState();
  const players = buildPlayers(forceMaps, personnelMaps, liveState);
  const bases = buildBases(forceMaps);
  const chat = includeSensitive ? buildChat(forceMaps, personnelMaps) : [];
  const forces = buildForceSummary(players, bases, forceMaps);
  const personnel = includeSensitive
    ? buildPersonnelSummary(personnelMaps, players)
    : {
        summary: {
          total: 0,
          inForce: 0,
          onLeave: 0,
          onHours: 0,
          promotionQueue: 0,
          incidents: 0,
          liveLinked: 0,
        },
        roster: [],
        promotionQueue: [],
        incidents: [],
        liveRoster: [],
      };
  const territories = buildTerritories(forceMaps, bases);
  const people = includeSensitive ? listPeople() : [];
  const validation = includeSensitive ? getValidationSummary() : { summary: { total: 0, pending: 0, autoValidated: 0, disputed: 0, weakEvidence: 0 } };
  const geofsStatusUpdatedAtUtc = getFileModifiedAtUtc("data/live/geofs-status.json") || getLiveStateUpdatedAt(liveState.rows);

  return {
    generatedAtUtc: new Date().toISOString(),
    live: {
      source: "data/live/geofs-status.json",
      sourceLabel: "geofs-status.json",
      updatedAtUtc: geofsStatusUpdatedAtUtc,
      refreshRecommendedMs: 5000,
    },
    liveDelayWarning: buildLiveDelayWarning(geofsStatusUpdatedAtUtc),
    summary: {
      playerCount: players.length,
      baseCount: bases.length,
      forceCount: forces.length,
      chatCount: chat.length,
      liveLinkedMembers: personnel.summary.liveLinked,
      peopleCount: people.length,
      incidentCount: validation.summary.total,
    },
    players,
    bases,
    forces,
    chat,
    personnel,
    territories,
    people,
    validation: validation.summary,
  };
}

export async function getIntelSnapshot() {
  if (isRemoteRuntime()) {
    try {
      const snapshot = await remoteSnapshot("intel");
      return attachRuntimeStatus(snapshot, createRuntimeStatus({
        mode: "remote",
        backendReachable: true,
        degraded: false,
        message: "Hosted frontend mode is active. Operational state is sourced from the external backend.",
      }));
    } catch (error) {
      return createEmptyIntelSnapshot(createRuntimeStatus({
        mode: "remote",
        backendReachable: false,
        degraded: true,
        message: `Backend operational data feed unavailable. Frontend is live, canonical state is unreachable. ${error?.message || ""}`.trim(),
      }));
    }
  }

  return attachRuntimeStatus(getLocalIntelSnapshot(), getRuntimeInfo());
}

export async function getPublicIntelSnapshot() {
  if (isRemoteRuntime()) {
    return createEmptyIntelSnapshot(createRuntimeStatus({
      mode: "remote",
      backendReachable: false,
      degraded: true,
      message: "Public intel snapshot is unavailable in hosted frontend mode without a local canonical data root.",
    }));
  }

  return attachRuntimeStatus(getLocalIntelSnapshot({ includeSensitive: false }), getRuntimeInfo());
}
