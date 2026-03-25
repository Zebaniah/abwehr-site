import { ensureValidationIngestion, getValidationSummary } from "./validation-store.js";
import { listPeople } from "./people-store.js";
import { readJson, readJsonl } from "./repo-store.js";

function normalizeTag(value) {
  return String(value || "").trim().toUpperCase();
}

function normalizeLookup(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeCountryName(value) {
  return String(value || "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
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

function buildPlayers(forceMaps, personnelMaps) {
  const activeState = readJson("data/monitoring/active-state.json", {});
  const globalMapState = readJson("data/monitoring/global-map-state.json", {});
  const active = Object.keys(activeState || {}).length ? activeState : globalMapState;
  const idBook = readJson("data/monitoring/id-book.json", {});
  const players = [];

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
    if (!force) continue;

    const forceTag = force.tag;
    const updatedAtUtc = row.updatedAtUtc || row.lastSeenUtc || null;
    const member = matchMember(personnelMaps, row);
    players.push({
      key: String(key),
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
      freshnessMinutes: updatedAtUtc ? Math.max(0, Math.round((Date.now() - new Date(updatedAtUtc).getTime()) / 60000)) : null,
      forceTag,
      forceName: force.force || forceTag,
      forceColor: force.color || forceMaps.colors[forceTag] || "#8b949e",
      ownerStatus: force.ownerStatus || "",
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

function buildTerritories(forceMaps, bases) {
  const territoryState = readJson("data/operations/territory-state.json", {});
  const territoryOverrides = readJson("data/operations/territory-name-overrides.json", {});
  const byCountry = new Map();
  const mapChart = readJson("data/imports/gmrp/mapchart-save.txt", {});

  for (const group of Object.values(mapChart?.groups || {})) {
    const label = String(group?.label || "").trim();
    const match = label.match(/^\[([^\]]+)\]\s*-\s*(.+)$/);
    const forceTag = match ? normalizeTag(match[1]) : "";
    const force = resolveForce(forceMaps, forceTag || label);
    for (const rawCountry of Array.isArray(group?.paths) ? group.paths : []) {
      const country = normalizeCountryName(rawCountry);
      if (!country) continue;
      const current = byCountry.get(country) || {
        country,
        currentOwnerTag: force?.tag || forceTag,
        currentOwnerForce: force?.force || String(match?.[2] || label || "").trim(),
        ownerStatus: force?.ownerStatus || "",
        color: force?.color || "#8b949e",
        baseCount: 0,
        sources: new Set(),
      };
      current.currentOwnerTag = force?.tag || current.currentOwnerTag;
      current.currentOwnerForce = force?.force || current.currentOwnerForce;
      current.ownerStatus = force?.ownerStatus || current.ownerStatus;
      current.color = force?.color || current.color;
      current.sources.add("mapchart");
      byCountry.set(country, current);
    }
  }

  for (const base of bases) {
    if (!base.country) continue;
    const current = byCountry.get(base.country) || {
      country: base.country,
      currentOwnerTag: base.currentOwnerTag,
      currentOwnerForce: base.currentOwnerForce,
      ownerStatus: base.ownerStatus,
      color: base.color,
      baseCount: 0,
      sources: new Set(),
    };
    current.baseCount += 1;
    current.sources.add("bases");
    byCountry.set(base.country, current);
  }

  for (const row of Object.values(territoryState || {})) {
    const country = String(row?.country || "").trim();
    if (!country) continue;
    const force = resolveForce(forceMaps, row.forceTag || row.forceName);
    const current = byCountry.get(country) || {
      country,
      currentOwnerTag: force?.tag || normalizeTag(row.forceTag),
      currentOwnerForce: force?.force || String(row.forceName || "").trim(),
      ownerStatus: String(row.ownerStatus || "").trim(),
      color: force?.color || "#8b949e",
      baseCount: 0,
      sources: new Set(),
    };
    current.currentOwnerTag = force?.tag || current.currentOwnerTag;
    current.currentOwnerForce = force?.force || current.currentOwnerForce;
    current.ownerStatus = force?.ownerStatus || current.ownerStatus;
    current.color = force?.color || current.color;
    current.sources.add("territory");
    byCountry.set(country, current);
  }

  return {
    rows: Array.from(byCountry.values()).map((row) => ({
      country: row.country,
      currentOwnerTag: row.currentOwnerTag,
      currentOwnerForce: row.currentOwnerForce,
      ownerStatus: row.ownerStatus,
      color: row.color,
      baseCount: row.baseCount,
      sources: Array.from(row.sources),
    })),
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

export function getIntelSnapshot() {
  ensureValidationIngestion();
  const forceMaps = buildForceMaps();
  const personnelMaps = buildPersonnelMaps();
  const players = buildPlayers(forceMaps, personnelMaps);
  const bases = buildBases(forceMaps);
  const chat = buildChat(forceMaps, personnelMaps);
  const forces = buildForceSummary(players, bases, forceMaps);
  const personnel = buildPersonnelSummary(personnelMaps, players);
  const territories = buildTerritories(forceMaps, bases);
  const people = listPeople();
  const validation = getValidationSummary();

  return {
    generatedAtUtc: new Date().toISOString(),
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
