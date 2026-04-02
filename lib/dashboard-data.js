import { remoteSnapshot } from "./backend-client.js";
import { isRemoteRuntime } from "./config.js";
import { getIntelSnapshot, getPublicIntelSnapshot } from "./intel-feed.js";
import { listSiteAudit, listSiteNotes } from "./audit-log.js";
import { getRuntimeInfo, readJson, readJsonAsync, readJsonl, readJsonlAsync } from "./repo-store.js";
import { getPeopleEvents, getPersonByRef, listPeople } from "./people-store.js";
import { ensureValidationIngestion, getIncidentByRef, getIncidentEvents, getValidationSummary, listIncidents } from "./validation-store.js";
import { resolveMemberAccessByLookup } from "./member-access.js";
import { createRuntimeStatus } from "./runtime-status.js";

function normalizeLookup(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeTag(value) {
  return String(value || "").trim().toUpperCase();
}

function toArray(value) {
  return Array.isArray(value) ? value : [];
}

function canonicalizeForceTag(tag, registry = []) {
  const lookup = normalizeTag(tag);
  const match = registry.find((row) => {
    return normalizeTag(row.tag) === lookup || toArray(row.aliases).some((alias) => normalizeTag(alias) === lookup);
  });
  return match?.tag || lookup;
}

function haversineNm(aLat, aLon, bLat, bLon) {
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

function sortNewest(a, b, field = "occurredAtUtc") {
  return String(b?.[field] || "").localeCompare(String(a?.[field] || ""));
}

function getRuntimeStatus() {
  return getRuntimeInfo();
}

export function getLocalRuntimeStatus() {
  return getRuntimeStatus();
}

async function getIntelData() {
  if (isRemoteRuntime()) return getIntelSnapshot();
  ensureValidationIngestion();
  return getIntelSnapshot();
}

async function getPublicIntelData() {
  return getPublicIntelSnapshot();
}

function getRegistry() {
  return readJson("data/operations/force-registry.json", []);
}

async function safeReadJsonAsync(path, fallback) {
  try {
    return await readJsonAsync(path, fallback);
  } catch {
    return fallback;
  }
}

async function safeReadJsonlAsync(path) {
  try {
    const rows = await readJsonlAsync(path);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

async function getOpsEventsAsync() {
  const rows = await safeReadJsonlAsync("data/operations/events.jsonl");
  return rows.sort((a, b) => sortNewest(a, b, "occurredAtUtc"));
}

export function getOpsEvents() {
  return readJsonl("data/operations/events.jsonl").sort((a, b) => sortNewest(a, b, "occurredAtUtc"));
}

export function getMutationAudit() {
  return readJsonl("data/audit/mutation-events.jsonl").sort((a, b) => sortNewest(a, b, "ts"));
}

export function getPatrolLogs() {
  return readJsonl("data/patrols/patrol-logs.jsonl").sort((a, b) => sortNewest(a, b, "loggedAtUtc"));
}

function createEmptyDashboardSnapshot(runtimeStatus) {
  return {
    intel: {
      generatedAtUtc: new Date().toISOString(),
      live: {
        source: "backend",
        sourceLabel: "backend snapshot",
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
      runtimeStatus,
    },
    runtimeStatus,
  };
}

export async function getDashboardSnapshot() {
  if (isRemoteRuntime()) {
    try {
      const snapshot = await remoteSnapshot("dashboard");
      const runtimeStatus = createRuntimeStatus({
        mode: "remote",
        backendReachable: true,
        degraded: false,
        message: "Hosted frontend mode is active. Operational state is sourced from the external backend.",
      });
      return {
        ...snapshot,
        intel: {
          ...(snapshot.intel || {}),
          runtimeStatus,
        },
        runtimeStatus,
      };
    } catch (error) {
      return createEmptyDashboardSnapshot(createRuntimeStatus({
        mode: "remote",
        backendReachable: false,
        degraded: true,
        message: `Backend operational data feed unavailable. Frontend is live, canonical state is unreachable. ${error?.message || ""}`.trim(),
      }));
    }
  }

  const intel = await getIntelData();
  return {
    intel,
    runtimeStatus: getRuntimeStatus(),
  };
}

export async function getMapWorkspaceData({ audience = "internal" } = {}) {
  const intel = audience === "public" ? await getPublicIntelData() : await getIntelData();
  const opsEvents = await getOpsEventsAsync();
  return {
    intel,
    opsEvents: opsEvents.slice(0, 12),
    runtimeStatus: intel.runtimeStatus || getRuntimeStatus(),
  };
}

export async function getIntelPageData() {
  const intel = await getIntelData();
  const opsEvents = await getOpsEventsAsync();
  return {
    intel,
    opsEvents,
    runtimeStatus: intel.runtimeStatus || getRuntimeStatus(),
  };
}

export function getForceOptions() {
  return getRegistry().map((row) => ({
    tag: row.tag,
    force: row.force,
    ownerStatus: row.ownerStatus || "",
    aliases: toArray(row.aliases),
  })).sort((a, b) => String(a.force || "").localeCompare(String(b.force || "")));
}

export async function getCampaignSummaries({ audience = "internal" } = {}) {
  const intel = audience === "public" ? await getPublicIntelData() : await getIntelData();
  const registry = getRegistry();
  const byCountry = new Map();
  const friendlyLaunchBases = intel.bases.filter((base) => canonicalizeForceTag(base.currentOwnerTag, registry) === "LUFT" && !base.isBombed);

  for (const territory of intel.territories.rows) {
    byCountry.set(territory.country, {
      country: territory.country,
      ownerTag: canonicalizeForceTag(territory.currentOwnerTag, registry),
      ownerForce: territory.currentOwnerForce,
      ownerStatus: territory.ownerStatus,
      color: territory.color,
      bases: [],
    });
  }

  for (const base of intel.bases) {
    if (!byCountry.has(base.country)) {
      byCountry.set(base.country, {
        country: base.country,
        ownerTag: canonicalizeForceTag(base.currentOwnerTag, registry),
        ownerForce: base.currentOwnerForce,
        ownerStatus: base.ownerStatus,
        color: base.color,
        bases: [],
      });
    }
    byCountry.get(base.country).bases.push(base);
  }

  return Array.from(byCountry.values()).map((row) => {
    const bases = row.bases;
    const bombed = bases.filter((base) => base.isBombed);
    const underRepair = bases.filter((base) => base.repairDueUtc);
    const ownerControlled = bases.filter((base) => canonicalizeForceTag(base.currentOwnerTag, registry) === row.ownerTag);
    const opposingControlled = bases.filter((base) => base.currentOwnerTag && canonicalizeForceTag(base.currentOwnerTag, registry) !== row.ownerTag);
    const luftLaunchBases = bases.filter((base) => canonicalizeForceTag(base.currentOwnerTag, registry) === "LUFT" && !base.isBombed);

    let nearestFriendlyLaunchBase = null;
    for (const base of bases) {
      if (!friendlyLaunchBases.length) break;
      const nearest = friendlyLaunchBases
        .filter((candidate) => candidate.baseId !== base.baseId)
        .map((candidate) => ({
          ...candidate,
          distanceNm: haversineNm(base.lat, base.lon, candidate.lat, candidate.lon),
        }))
        .sort((a, b) => a.distanceNm - b.distanceNm)[0];
      if (nearest && (!nearestFriendlyLaunchBase || nearest.distanceNm < nearestFriendlyLaunchBase.distanceNm)) {
        nearestFriendlyLaunchBase = nearest;
      }
    }

    const targetOrder = opposingControlled
      .map((base) => ({
        ...base,
        priorityScore: (base.isBombed ? 1 : 4) + (base.fobExpiryUtc ? 3 : 0) + (base.statusText === "operational" ? 3 : 1),
      }))
      .sort((a, b) => b.priorityScore - a.priorityScore || a.name.localeCompare(b.name))
      .slice(0, 5);

    let status = "stable";
    if (bombed.length || underRepair.length) status = "damaged";
    if (opposingControlled.length && ownerControlled.length) status = "contested";
    if (!ownerControlled.length && opposingControlled.length) status = "exposed";
    if (ownerControlled.length && opposingControlled.length <= 1) status = "nearly secured";

    return {
      ...row,
      status,
      baseCount: bases.length,
      ownerControlledCount: ownerControlled.length,
      opposingControlledCount: opposingControlled.length,
      bombedCount: bombed.length,
      underRepairCount: underRepair.length,
      luftLaunchBases,
      nearestFriendlyLaunchBase,
      targetOrder,
      bases,
    };
  }).sort((a, b) => a.country.localeCompare(b.country));
}

export async function getForceProfiles({ audience = "internal" } = {}) {
  const intel = audience === "public" ? await getPublicIntelData() : await getIntelData();
  const opsEvents = getOpsEvents();
  const registry = getRegistry();
  return intel.forces.map((force) => {
    const territories = intel.territories.rows.filter((row) => canonicalizeForceTag(row.currentOwnerTag, registry) === force.tag);
    const bases = intel.bases.filter((row) => canonicalizeForceTag(row.currentOwnerTag, registry) === force.tag);
    const players = intel.players.filter((row) => canonicalizeForceTag(row.forceTag, registry) === force.tag);
    const countries = territories.map((row) => row.country).filter(Boolean).sort((a, b) => a.localeCompare(b));
    const recentEvents = opsEvents.filter((event) => {
      return normalizeLookup(event?.payload?.ownerTag) === normalizeLookup(force.tag) ||
        normalizeLookup(event?.subjectRefs?.force) === normalizeLookup(force.force);
    }).slice(0, 8);
    const recentMentions = intel.chat.filter((row) => row.forceTag === force.tag).slice(0, 8);
    const damagedBases = bases.filter((base) => base.isBombed || base.repairDueUtc);
    const pressure = players.length * 3 + recentEvents.length * 2 + damagedBases.length;
    const pressureLevel = pressure >= 12 ? "surge" : pressure >= 6 ? "active" : pressure >= 2 ? "steady" : "quiet";

    return {
      ...force,
      territories,
      countries,
      bases,
      players,
      recentEvents,
      recentMentions,
      damagedBases,
      pressure,
      pressureLevel,
    };
  }).sort((a, b) => b.pressure - a.pressure || a.force.localeCompare(b.force));
}

export async function getForceDetailData(forceRef) {
  const force = (await getForceProfiles()).find((row) => {
    return normalizeLookup(row.tag) === normalizeLookup(forceRef) || normalizeLookup(row.force) === normalizeLookup(forceRef);
  }) || null;
  if (!force) return null;

  const siteAudit = listSiteAudit();
  const siteNotes = listSiteNotes();
  const auditTrail = siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(force.tag))
    .slice(0, 12);
  const notes = siteNotes
    .filter((row) => row.targetType === "force" && normalizeLookup(row.targetId) === normalizeLookup(force.tag))
    .slice(0, 12);
  const combinedHistory = [
    ...force.recentEvents.map((event) => ({
      kind: "ops",
      at: event.occurredAtUtc || event.recordedAtUtc,
      title: String(event.eventType || "").replaceAll("_", " "),
      summary: event.notes || event.payload?.summary || "Operational event",
      actor: event.actor?.actorWebsiteUsername || event.actor?.actorDiscordUsername || "Unknown",
    })),
    ...auditTrail.map((event) => ({
      kind: "audit",
      at: event.ts,
      title: String(event.action || "site change").replaceAll("_", " "),
      summary: event.reason || "Site change",
      actor: event.actorUsername || "Unknown",
      changedFields: event.changedFields || [],
    })),
  ].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

  return {
    force,
    auditTrail,
    notes,
    combinedHistory,
    lastChanged: combinedHistory[0] || null,
  };
}

export async function getBaseDirectory({ audience = "internal" } = {}) {
  const intel = audience === "public" ? await getPublicIntelData() : await getIntelData();
  const opsEvents = getOpsEvents();
  const friendlyLaunchBases = intel.bases.filter((base) => base.currentOwnerTag === "LUFT" && !base.isBombed);
  return intel.bases.map((base) => {
    const nearbyBases = intel.bases
      .filter((candidate) => candidate.baseId !== base.baseId)
      .map((candidate) => ({
        ...candidate,
        distanceNm: haversineNm(base.lat, base.lon, candidate.lat, candidate.lon),
      }))
      .sort((a, b) => a.distanceNm - b.distanceNm)
      .slice(0, 5);

    const nearestFriendlyLaunchBase = friendlyLaunchBases
      .filter((candidate) => candidate.baseId !== base.baseId)
      .map((candidate) => ({
        ...candidate,
        distanceNm: haversineNm(base.lat, base.lon, candidate.lat, candidate.lon),
      }))
      .sort((a, b) => a.distanceNm - b.distanceNm)[0] || null;

    const history = opsEvents.filter((event) => {
      return normalizeLookup(event?.subjectRefs?.baseId) === normalizeLookup(base.baseId) ||
        normalizeLookup(event?.subjectRefs?.icao) === normalizeLookup(base.icao);
    }).slice(0, 8);

    return {
      ...base,
      nearbyBases,
      nearestFriendlyLaunchBase,
      history,
      campaignCountry: base.country,
      campaignStatus: base.isBombed ? "damaged" : base.currentOwnerTag === "LUFT" ? "friendly" : "hostile",
    };
  });
}

export async function getBaseDetailData(baseRef) {
  const directory = await getBaseDirectory();
  const base = directory.find((row) => {
    return normalizeLookup(row.baseId) === normalizeLookup(baseRef) || normalizeLookup(row.icao) === normalizeLookup(baseRef);
  }) || null;
  if (!base) return null;

  const siteAudit = listSiteAudit();
  const siteNotes = listSiteNotes();
  const auditTrail = siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(base.baseId))
    .slice(0, 12);
  const notes = siteNotes
    .filter((row) => row.targetType === "base" && normalizeLookup(row.targetId) === normalizeLookup(base.baseId))
    .slice(0, 12);
  const combinedHistory = [
    ...base.history.map((event) => ({
      kind: "ops",
      at: event.occurredAtUtc || event.recordedAtUtc,
      title: String(event.eventType || "").replaceAll("_", " "),
      summary: event.notes || event.payload?.summary || "Operational event",
      actor: event.actor?.actorWebsiteUsername || event.actor?.actorDiscordUsername || "Unknown",
    })),
    ...auditTrail.map((event) => ({
      kind: "audit",
      at: event.ts,
      title: String(event.action || "site change").replaceAll("_", " "),
      summary: event.reason || "Site change",
      actor: event.actorUsername || "Unknown",
      changedFields: event.changedFields || [],
    })),
  ].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

  return {
    base,
    auditTrail,
    notes,
    combinedHistory,
    lastChanged: combinedHistory[0] || null,
  };
}

export async function getTerritoryDetailData(countryRef) {
  const campaigns = await getCampaignSummaries();
  const campaign = campaigns.find((row) => normalizeLookup(row.country) === normalizeLookup(countryRef)) || null;
  if (!campaign) return null;

  const siteAudit = listSiteAudit();
  const siteNotes = listSiteNotes();
  const opsEvents = getOpsEvents();
  const auditTrail = siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(campaign.country))
    .slice(0, 12);
  const notes = siteNotes
    .filter((row) => row.targetType === "country" && normalizeLookup(row.targetId) === normalizeLookup(campaign.country))
    .slice(0, 12);
  const combinedHistory = [
    ...opsEvents
      .filter((event) => normalizeLookup(event.subjectRefs?.country) === normalizeLookup(campaign.country))
      .slice(0, 8)
      .map((event) => ({
        kind: "ops",
        at: event.occurredAtUtc || event.recordedAtUtc,
        title: String(event.eventType || "").replaceAll("_", " "),
        summary: event.notes || event.payload?.summary || "Operational event",
        actor: event.actor?.actorWebsiteUsername || event.actor?.actorDiscordUsername || "Unknown",
      })),
    ...auditTrail.map((event) => ({
      kind: "audit",
      at: event.ts,
      title: String(event.action || "site change").replaceAll("_", " "),
      summary: event.reason || "Site change",
      actor: event.actorUsername || "Unknown",
      changedFields: event.changedFields || [],
    })),
  ].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

  return {
    campaign,
    auditTrail,
    notes,
    combinedHistory,
    lastChanged: combinedHistory[0] || null,
  };
}

export async function getHistoryFeed() {
  const opsEvents = getOpsEvents();
  const siteAudit = listSiteAudit();
  const mutationAudit = getMutationAudit();
  const incidents = listIncidents();
  const ops = opsEvents.map((event) => ({
    kind: "ops",
    at: event.occurredAtUtc || event.recordedAtUtc,
    title: String(event.eventType || "").replaceAll("_", " "),
    summary: event.notes || event.subjectRefs?.icao || event.subjectRefs?.country || "Operational event",
    event,
  }));
  const audit = siteAudit.map((event) => ({
    kind: "audit",
    at: event.ts,
    title: String(event.action || event.category || "site change").replaceAll("_", " "),
    summary: event.reason || event.targetLabel || event.targetId || "Site change",
    event,
  }));
  const patrol = mutationAudit.map((event) => ({
    kind: "mutation",
    at: event.ts,
    title: String(event.type || "mutation").replaceAll("_", " "),
    summary: event.target || event.actorDiscordUsername || "Mutation event",
    event,
  }));
  const incidentFeed = incidents.map((event) => ({
    kind: "incident",
    at: event.occurredAtUtc || event.createdAtUtc,
    title: `${String(event.type || "incident").replaceAll("_", " ")} · ${event.result || "pending"}`,
    summary: event.targetBaseLabel || event.rawMessage || "Auto-detected incident",
    event,
  }));
  return [...ops, ...audit, ...patrol, ...incidentFeed].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
}

export async function getPatrolDashboard() {
  const intel = await getIntelData();
  const patrolLogs = getPatrolLogs();
  const mutationAudit = getMutationAudit();
  const members = new Map(intel.personnel.roster.map((member) => [member.memberId, member]));
  const activePatrols = Object.entries(readJson("data/live/active-patrols.json", {})).map(([key, value]) => ({
    patrolId: key,
    ...value,
  }));
  const recentPatrols = patrolLogs.slice(0, 24).map((row) => ({
    ...row,
    member: members.get(row.memberId) || null,
  }));
  const anomalies = recentPatrols.filter((row) => row.effectiveDurationMinutes >= 240 || !row.time?.startUtc || !row.time?.endUtc).slice(0, 8);
  const longestPatrols = [...patrolLogs]
    .sort((a, b) => Number(b.effectiveDurationMinutes || 0) - Number(a.effectiveDurationMinutes || 0))
    .slice(0, 8)
    .map((row) => ({
      ...row,
      member: members.get(row.memberId) || null,
    }));
  const recentCorrections = mutationAudit
    .filter((row) => String(row.type || "").includes("patrol"))
    .slice(0, 8);

  return {
    activePatrols,
    recentPatrols,
    anomalies,
    longestPatrols,
    recentCorrections,
    patrolLeaderboard: readJson("data/patrols/patrol-leaderboard.json", []).map((row) => ({
      ...row,
      member: members.get(row.memberId) || null,
    })),
    squadronLeaderboard: readJson("data/patrols/squadron-leaderboard.json", []),
  };
}

export async function getPublicLeaderboardData({ highlightedMemberId = "" } = {}) {
  const rows = await safeReadJsonAsync("data/patrols/patrol-leaderboard.json", []);
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    memberId: String(row.memberId || "").trim(),
    displayName: String(row.displayName || row.name || "Unknown").trim(),
    hours: Number(row.hours || 0),
    minutes: Number(row.minutes || 0),
    rank: Number(row.rank || 0),
    isHighlighted: highlightedMemberId && String(row.memberId || "").trim() === String(highlightedMemberId || "").trim(),
  }));
}

export async function getPublicOpsSummaryData() {
  const territoryState = await safeReadJsonAsync("data/operations/territory-state.json", {});
  const baseState = await safeReadJsonAsync("data/operations/base-state.json", []);
  const forceRegistry = await safeReadJsonAsync("data/operations/force-registry.json", []);
  const territories = Object.values(territoryState || {});
  const bases = Array.isArray(baseState) ? baseState : [];
  const forces = Array.isArray(forceRegistry) ? forceRegistry : [];
  return {
    territories,
    bases,
    forces,
    summary: {
      territoriesOwned: territories.filter((row) => normalizeTag(row.forceTag || row.currentOwnerTag) === "LUFT").length,
      activeBases: bases.filter((row) => normalizeTag(row.currentOwnerTag) === "LUFT" && !row.isBombed).length,
      bombedBases: bases.filter((row) => Boolean(row.isBombed)).length,
      trackedForces: forces.length,
    },
  };
}

export function getPilotPatrolHistory(memberId) {
  return getPatrolLogs()
    .filter((row) => String(row.memberId || "").trim() === String(memberId || "").trim())
    .map((row) => ({
      patrolId: row.patrolId || row.patrolLogId,
      patrolNumber: row.patrolNumber || row.patrolId || row.patrolLogId,
      date: String(row.startUtc || row.loggedAtUtc || "").slice(0, 10),
      durationMinutes: Number(row.effectiveDurationMinutes || row.durationMinutes || 0),
      hours: Number(row.effectiveDurationMinutes || row.durationMinutes || 0) / 60,
      status: row.status || row.lifecycleState || "effective",
      startUtc: row.startUtc || null,
      endUtc: row.endUtc || null,
    }));
}

export async function getPilotIntelSummaryData() {
  const recentEvents = (await getOpsEventsAsync()).slice(0, 50);
  const publicOps = await getPublicOpsSummaryData();
  return {
    recentEvents,
    summary: publicOps.summary,
    territories: publicOps.territories,
    bases: publicOps.bases,
  };
}

export async function getPatrolDetailData(patrolRef) {
  const intel = await getIntelData();
  const patrolLogs = getPatrolLogs();
  const patrol = patrolLogs.find((row) => {
    return normalizeLookup(row.patrolId) === normalizeLookup(patrolRef)
      || normalizeLookup(row.patrolLogId) === normalizeLookup(patrolRef)
      || normalizeLookup(row.patrolNumber) === normalizeLookup(patrolRef);
  }) || null;
  if (!patrol) return null;
  const siteAudit = listSiteAudit();
  const siteNotes = listSiteNotes();
  const mutationAudit = getMutationAudit();
  const member = intel.personnel.roster.find((row) => row.memberId === patrol.memberId) || null;
  const auditTrail = siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(patrol.patrolId || patrol.patrolLogId))
    .slice(0, 12);
  const mutationTrail = mutationAudit
    .filter((row) => normalizeLookup(row.target) === normalizeLookup(patrol.patrolId) || normalizeLookup(row.target) === normalizeLookup(patrol.patrolLogId))
    .slice(0, 12);
  const notes = siteNotes
    .filter((row) => row.targetType === "patrol" && (normalizeLookup(row.targetId) === normalizeLookup(patrol.patrolId) || normalizeLookup(row.targetId) === normalizeLookup(patrol.patrolLogId)))
    .slice(0, 12);
  const combinedHistory = [
    ...mutationTrail.map((event) => ({
      kind: "mutation",
      at: event.ts,
      title: String(event.type || "mutation").replaceAll("_", " "),
      summary: event.reason || event.patch?.notes || "Patrol mutation",
      actor: event.actorDiscordUsername || "Unknown",
    })),
    ...auditTrail.map((event) => ({
      kind: "audit",
      at: event.ts,
      title: String(event.action || "site change").replaceAll("_", " "),
      summary: event.reason || "Site change",
      actor: event.actorUsername || "Unknown",
      changedFields: event.changedFields || [],
    })),
  ].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

  return {
    patrol: { ...patrol, member },
    auditTrail,
    mutationTrail,
    notes,
    combinedHistory,
    lastChanged: combinedHistory[0] || null,
  };
}

export async function getPersonnelDashboard() {
  const intel = await getIntelData();
  return {
    ...intel.personnel,
    importedNotes: readJsonl("data/investigations/imported-sheet-notes.jsonl"),
    siteNotes: listSiteNotes().filter((note) => note.targetType === "member"),
  };
}

export async function getPersonnelDetailData(memberRef) {
  const intel = await getIntelData();
  const siteAudit = listSiteAudit();
  const mutationAudit = getMutationAudit();
  const siteNotes = listSiteNotes();
  const member = intel.personnel.roster.find((row) => normalizeLookup(row.memberId) === normalizeLookup(memberRef)) || null;
  if (!member) return null;
  const auditTrail = siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(member.memberId))
    .slice(0, 12);
  const mutationTrail = mutationAudit
    .filter((row) => normalizeLookup(row.target) === normalizeLookup(member.displayName) || normalizeLookup(row.target) === normalizeLookup(member.memberId))
    .slice(0, 12);
  const notes = siteNotes
    .filter((row) => row.targetType === "member" && normalizeLookup(row.targetId) === normalizeLookup(member.memberId))
    .slice(0, 12);
  const combinedHistory = [
    ...mutationTrail.map((event) => ({
      kind: "mutation",
      at: event.ts,
      title: String(event.type || "mutation").replaceAll("_", " "),
      summary: event.patch?.newRank || event.patch?.certification || event.result || "Personnel change",
      actor: event.actorDiscordUsername || "Unknown",
    })),
    ...auditTrail.map((event) => ({
      kind: "audit",
      at: event.ts,
      title: String(event.action || "site change").replaceAll("_", " "),
      summary: event.reason || "Site change",
      actor: event.actorUsername || "Unknown",
      changedFields: event.changedFields || [],
    })),
  ].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

  return {
    member,
    auditTrail,
    mutationTrail,
    notes,
    combinedHistory,
    lastChanged: combinedHistory[0] || null,
  };
}

export async function getAdminDashboard() {
  const users = readJson("data/auth/users.json", []).map((user) => {
    const memberResolution = user.memberLookup ? resolveMemberAccessByLookup(user.memberLookup) : null;
    return {
      ...user,
      memberId: memberResolution?.member?.memberId || "",
      memberName: memberResolution?.member?.displayName || memberResolution?.member?.profile?.serverName || "",
      authAvailability: {
        local: Boolean(user.password?.hash),
        discord: Boolean(user.discordUserId),
      },
    };
  });
  return {
    users,
    rules: readJson("data/operations/rules.json", {}),
    siteAudit: listSiteAudit(),
  };
}

function buildPersonTimeline({ incidents, siteAudit, peopleEvents, patrolLogs, opsEvents }, person) {
  const incidentTimeline = incidents
    .filter((incident) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId)))
    .map((incident) => ({
      kind: "incident",
      at: incident.occurredAtUtc || incident.createdAtUtc,
      title: `${String(incident.type || "incident").replaceAll("_", " ")} · ${incident.status || incident.result || "pending"}`,
      summary: incident.rawMessage || incident.targetBaseLabel || "Incident record",
    }));
  const auditTrail = siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(person.personId))
    .map((row) => ({
      kind: "audit",
      at: row.ts,
      title: String(row.action || "site change").replaceAll("_", " "),
      summary: row.reason || row.targetLabel || "Dossier change",
    }));
  const personEvents = peopleEvents
    .filter((row) => normalizeLookup(row.personId) === normalizeLookup(person.personId))
    .map((row) => ({
      kind: "dossier",
      at: row.ts,
      title: String(row.action || "person event").replaceAll("_", " "),
      summary: row.reason || row.sourceRef?.message || "Dossier event",
    }));
  const patrolTimeline = patrolLogs
    .filter((row) => normalizeLookup(row.memberId) === normalizeLookup(person.memberId) || toArray(person.linkedPatrolIds).some((patrolId) => normalizeLookup(patrolId) === normalizeLookup(row.patrolId)))
    .map((row) => ({
      kind: "patrol",
      at: row.time?.sortAnchorUtc || row.loggedAtUtc,
      title: `patrol ${row.patrolNumber || row.patrolId}`,
      summary: `${row.effectiveDurationMinutes || row.durationMinutes || 0} min${row.route ? ` · ${row.route}` : ""}`,
    }));
  const opsTimeline = opsEvents
    .filter((event) => normalizeLookup(event.subjectRefs?.memberId) === normalizeLookup(person.memberId))
    .map((event) => ({
      kind: "ops",
      at: event.occurredAtUtc || event.recordedAtUtc,
      title: String(event.eventType || "ops").replaceAll("_", " "),
      summary: event.notes || event.payload?.summary || "Operational event",
    }));
  return [...incidentTimeline, ...auditTrail, ...personEvents, ...patrolTimeline, ...opsTimeline].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
}

export async function getPeopleDashboard() {
  const intel = await getIntelData();
  const people = listPeople();
  const incidents = listIncidents();
  return people.map((person) => {
    const livePlayer = intel.players.find((row) => normalizeLookup(row.callsign) === normalizeLookup(person.currentCallsign))
      || intel.players.find((row) => (person.identity?.geoFsUserIds || []).includes(String(row.userId || "").trim()))
      || null;
    const incidentCount = incidents.filter((incident) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId))).length;
    const member = intel.personnel.roster.find((row) => normalizeLookup(row.memberId) === normalizeLookup(person.memberId)) || null;
    return {
      ...person,
      shortName: person.referredName || person.nickname || person.displayName || person.currentCallsign || "Unknown",
      member,
      livePlayer,
      incidentCount,
      opponentCount: Array.from(new Set(incidents
        .filter((incident) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId)))
        .flatMap((incident) => incident.involvedPeople.map((entry) => entry.personId))
        .filter((personId) => normalizeLookup(personId) !== normalizeLookup(person.personId)))).length,
      alliedCount: Array.from(new Set(incidents
        .filter((incident) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId)))
        .flatMap((incident) => incident.involvedPeople.filter((entry) => normalizeTag(entry.forceTag) === normalizeTag(person.currentForceTag)).map((entry) => entry.personId))
        .filter((personId) => normalizeLookup(personId) !== normalizeLookup(person.personId)))).length,
    };
  }).sort((a, b) => String(b.lastSeenAtUtc || "").localeCompare(String(a.lastSeenAtUtc || "")));
}

export async function getPersonDetailData(personRef) {
  const intel = await getIntelData();
  const people = listPeople();
  const incidents = listIncidents();
  const siteAudit = listSiteAudit();
  const siteNotes = listSiteNotes();
  const patrolLogs = getPatrolLogs();
  const opsEvents = getOpsEvents();
  const peopleEvents = getPeopleEvents();
  const person = people.find((row) => normalizeLookup(row.personId) === normalizeLookup(personRef))
    || getPersonByRef(personRef)
    || null;
  if (!person) return null;
  const memberRefs = [
    person.memberId,
    ...(person.identity?.memberIds || []),
  ].filter(Boolean);
  const member = intel.personnel.roster.find((row) => {
    return memberRefs.some((memberId) => normalizeLookup(row.memberId) === normalizeLookup(memberId));
  }) || null;
  const relatedIncidents = incidents
    .filter((incident) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId)))
    .sort((a, b) => sortNewest(a, b, "occurredAtUtc"));
  const linkedBases = intel.bases.filter((base) => toArray(person.linkedBaseIds).some((baseId) => normalizeLookup(baseId) === normalizeLookup(base.baseId)));
  const linkedPatrols = patrolLogs.filter((row) => normalizeLookup(row.memberId) === normalizeLookup(person.memberId) || toArray(person.linkedPatrolIds).some((patrolId) => normalizeLookup(patrolId) === normalizeLookup(row.patrolId)));
  const relatedPeopleIds = Array.from(new Set(relatedIncidents.flatMap((incident) => incident.involvedPeople.map((entry) => entry.personId)).filter((personId) => normalizeLookup(personId) !== normalizeLookup(person.personId))));
  const relatedPeople = people.filter((row) => relatedPeopleIds.some((personId) => normalizeLookup(personId) === normalizeLookup(row.personId)));
  const combinedHistory = buildPersonTimeline({ incidents, siteAudit, peopleEvents, patrolLogs, opsEvents }, person);

  return {
    person,
    member,
    incidents: relatedIncidents,
    linkedBases,
    linkedPatrols,
    relatedPeople,
    combinedHistory,
    auditTrail: siteAudit.filter((row) => {
      return normalizeLookup(row.targetId) === normalizeLookup(person.personId) || normalizeLookup(row.targetId) === normalizeLookup(person.memberId);
    }).slice(0, 20),
    notes: siteNotes.filter((row) => {
      return (row.targetType === "person" || row.targetType === "member") &&
        (normalizeLookup(row.targetId) === normalizeLookup(person.personId) || normalizeLookup(row.targetId) === normalizeLookup(person.memberId));
    }).slice(0, 20),
    lastChanged: combinedHistory[0] || null,
  };
}

export async function getValidationDashboard() {
  const validation = getValidationSummary();
  return {
    summary: validation.summary,
    expiringTimers: validation.expiringTimers,
    chatInvalid: validation.incidents.filter((incident) => incident.status === "chat-invalid"),
    chatPassNeedsReview: validation.incidents.filter((incident) => incident.status === "chat-pass-needs-review"),
    chatPassStateApplied: validation.incidents.filter((incident) => incident.status === "chat-pass-state-applied"),
    manuallyInvalidated: validation.incidents.filter((incident) => incident.status === "manually-invalidated"),
    manuallyValidated: validation.incidents.filter((incident) => incident.status === "manually-validated"),
    ambiguousTarget: validation.incidents.filter((incident) => incident.status === "ambiguous-target"),
    dependencyBroken: validation.incidents.filter((incident) => incident.status === "dependency-broken"),
    alerts: validation.alerts || [],
    effects: validation.effects || [],
    incidents: validation.incidents,
  };
}

export async function getIncidentDetailData(incidentRef) {
  const intel = await getIntelData();
  const validation = getValidationSummary();
  const incidentEvents = getIncidentEvents();
  const people = listPeople();
  const incident = validation.incidents.find((row) => normalizeLookup(row.incidentId) === normalizeLookup(incidentRef))
    || getIncidentByRef(incidentRef)
    || null;
  if (!incident) return null;
  const linkedPeople = people.filter((person) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId)));
  const linkedBases = intel.bases.filter((base) => [incident.targetBaseId, ...toArray(incident.involvedBaseIds)].some((baseId) => normalizeLookup(baseId) === normalizeLookup(base.baseId)));
  const linkedForces = intel.forces.filter((force) => toArray(incident.involvedForceTags).some((tag) => normalizeLookup(tag) === normalizeLookup(force.tag)));
  const downstream = validation.incidents.filter((row) => toArray(row.parentIncidentIds).some((dependencyId) => normalizeLookup(dependencyId) === normalizeLookup(incident.incidentId)));
  const parents = validation.incidents.filter((row) => toArray(incident.parentIncidentIds).some((dependencyId) => normalizeLookup(dependencyId) === normalizeLookup(row.incidentId)));
  const notifications = (validation.alerts || []).filter((row) => normalizeLookup(row.incidentId) === normalizeLookup(incident.incidentId));
  return {
    incident,
    linkedPeople,
    linkedBases,
    linkedForces,
    downstream,
    parents,
    notifications,
    effectHistory: toArray(incident.stateEffectIds).map((effectId) => {
      return (validation.effects || []).find((effect) => normalizeLookup(effect.effectId) === normalizeLookup(effectId)) || null;
    }).filter(Boolean),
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
