import { fetchBackendSnapshot } from "./backend-client.js";
import { isRemoteRuntime } from "./config.js";
import { getIntelSnapshot } from "./intel-feed.js";
import { listSiteAudit, listSiteNotes } from "./audit-log.js";
import { getRuntimeInfo, readJson, readJsonl } from "./repo-store.js";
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
      ...(runtimeStatus.mode === "remote" ? {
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
      } : {}),
      runtimeStatus,
    },
    opsEvents: [],
    patrolLogs: [],
    siteAudit: [],
    siteNotes: [],
    mutationAudit: [],
    people: [],
    peopleEvents: [],
    incidents: [],
    incidentEvents: [],
    validation: {
      summary: {
        total: 0,
        pending: 0,
        autoValidated: 0,
        disputed: 0,
        weakEvidence: 0,
      },
      incidents: [],
      recentlyInvalidated: [],
      dependencyBreaks: [],
      expiringTimers: [],
    },
    activePatrols: {},
    patrolTotals: {},
    patrolLeaderboard: [],
    squadronLeaderboard: [],
    runtimeStatus,
  };
}

export async function getDashboardSnapshot() {
  if (isRemoteRuntime()) {
    try {
      const snapshot = await fetchBackendSnapshot("/api/abwehr/dashboard-snapshot");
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

  ensureValidationIngestion();
  const intel = await getIntelSnapshot();
  const opsEvents = getOpsEvents();
  const patrolLogs = getPatrolLogs();
  const siteAudit = listSiteAudit();
  const siteNotes = listSiteNotes();
  const mutationAudit = getMutationAudit();
  const people = listPeople();
  const incidents = listIncidents();
  const validation = getValidationSummary();
  const activePatrols = readJson("data/live/active-patrols.json", {});
  const patrolTotals = readJson("data/patrols/patrol-totals.json", {});
  const patrolLeaderboard = readJson("data/patrols/patrol-leaderboard.json", []);
  const squadronLeaderboard = readJson("data/patrols/squadron-leaderboard.json", []);

  return {
    intel,
    opsEvents,
    patrolLogs,
    siteAudit,
    siteNotes,
    mutationAudit,
    people,
    peopleEvents: getPeopleEvents(),
    incidents,
    incidentEvents: getIncidentEvents(),
    validation,
    activePatrols,
    patrolTotals,
    patrolLeaderboard,
    squadronLeaderboard,
    users: readJson("data/auth/users.json", []),
    rules: readJson("data/operations/rules.json", {}),
    importedNotes: readJsonl("data/investigations/imported-sheet-notes.jsonl"),
    runtimeStatus: getRuntimeInfo(),
  };
}

function getRegistryForSnapshot(snapshot) {
  const remoteRegistry = Array.isArray(snapshot?.intel?.forces) ? snapshot.intel.forces.map((row) => ({
    tag: row.tag,
    force: row.force,
    ownerStatus: row.ownerStatus || "",
    aliases: toArray(row.aliases),
  })) : [];
  return remoteRegistry.length ? remoteRegistry : readJson("data/operations/force-registry.json", []);
}

export function getForceOptions(snapshot = null) {
  const registry = getRegistryForSnapshot(snapshot);
  return registry.map((row) => ({
    tag: row.tag,
    force: row.force,
    ownerStatus: row.ownerStatus || "",
    aliases: toArray(row.aliases),
  })).sort((a, b) => String(a.force || "").localeCompare(String(b.force || "")));
}

export function getCampaignSummaries(snapshot) {
  const registry = getRegistryForSnapshot(snapshot);
  const byCountry = new Map();
  const friendlyLaunchBases = snapshot.intel.bases.filter((base) => canonicalizeForceTag(base.currentOwnerTag, registry) === "LUFT" && !base.isBombed);

  for (const territory of snapshot.intel.territories.rows) {
    byCountry.set(territory.country, {
      country: territory.country,
      ownerTag: canonicalizeForceTag(territory.currentOwnerTag, registry),
      ownerForce: territory.currentOwnerForce,
      ownerStatus: territory.ownerStatus,
      color: territory.color,
      bases: [],
    });
  }

  for (const base of snapshot.intel.bases) {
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

export function getForceProfiles(snapshot) {
  const registry = getRegistryForSnapshot(snapshot);
  return snapshot.intel.forces.map((force) => {
    const territories = snapshot.intel.territories.rows.filter((row) => canonicalizeForceTag(row.currentOwnerTag, registry) === force.tag);
    const bases = snapshot.intel.bases.filter((row) => canonicalizeForceTag(row.currentOwnerTag, registry) === force.tag);
    const players = snapshot.intel.players.filter((row) => canonicalizeForceTag(row.forceTag, registry) === force.tag);
    const countries = territories.map((row) => row.country).filter(Boolean).sort((a, b) => a.localeCompare(b));
    const recentEvents = snapshot.opsEvents.filter((event) => {
      return normalizeLookup(event?.payload?.ownerTag) === normalizeLookup(force.tag) ||
        normalizeLookup(event?.subjectRefs?.force) === normalizeLookup(force.force);
    }).slice(0, 8);
    const recentMentions = snapshot.intel.chat.filter((row) => row.forceTag === force.tag).slice(0, 8);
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

export function getForceDetailData(snapshot, forceRef) {
  const force = getForceProfiles(snapshot).find((row) => {
    return normalizeLookup(row.tag) === normalizeLookup(forceRef) || normalizeLookup(row.force) === normalizeLookup(forceRef);
  }) || null;
  if (!force) return null;

  const auditTrail = snapshot.siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(force.tag))
    .slice(0, 12);
  const notes = snapshot.siteNotes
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

export function getBaseDirectory(snapshot) {
  const friendlyLaunchBases = snapshot.intel.bases.filter((base) => base.currentOwnerTag === "LUFT" && !base.isBombed);
  return snapshot.intel.bases.map((base) => {
    const nearbyBases = snapshot.intel.bases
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

    const history = snapshot.opsEvents.filter((event) => {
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

export function getBaseDetailData(snapshot, baseRef) {
  const directory = getBaseDirectory(snapshot);
  const base = directory.find((row) => {
    return normalizeLookup(row.baseId) === normalizeLookup(baseRef) || normalizeLookup(row.icao) === normalizeLookup(baseRef);
  }) || null;
  if (!base) return null;

  const auditTrail = snapshot.siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(base.baseId))
    .slice(0, 12);
  const notes = snapshot.siteNotes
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

export function getTerritoryDetailData(snapshot, countryRef) {
  const campaign = getCampaignSummaries(snapshot).find((row) => normalizeLookup(row.country) === normalizeLookup(countryRef)) || null;
  if (!campaign) return null;

  const auditTrail = snapshot.siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(campaign.country))
    .slice(0, 12);
  const notes = snapshot.siteNotes
    .filter((row) => row.targetType === "country" && normalizeLookup(row.targetId) === normalizeLookup(campaign.country))
    .slice(0, 12);
  const combinedHistory = [
    ...snapshot.opsEvents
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

export function getHistoryFeed(snapshot) {
  const ops = snapshot.opsEvents.map((event) => ({
    kind: "ops",
    at: event.occurredAtUtc || event.recordedAtUtc,
    title: String(event.eventType || "").replaceAll("_", " "),
    summary: event.notes || event.subjectRefs?.icao || event.subjectRefs?.country || "Operational event",
    event,
  }));
  const audit = snapshot.siteAudit.map((event) => ({
    kind: "audit",
    at: event.ts,
    title: String(event.action || event.category || "site change").replaceAll("_", " "),
    summary: event.reason || event.targetLabel || event.targetId || "Site change",
    event,
  }));
  const patrol = snapshot.mutationAudit.map((event) => ({
    kind: "mutation",
    at: event.ts,
    title: String(event.type || "mutation").replaceAll("_", " "),
    summary: event.target || event.actorDiscordUsername || "Mutation event",
    event,
  }));

  const incidents = snapshot.incidents.map((event) => ({
    kind: "incident",
    at: event.occurredAtUtc || event.createdAtUtc,
    title: `${String(event.type || "incident").replaceAll("_", " ")} · ${event.result || "pending"}`,
    summary: event.targetBaseLabel || event.rawMessage || "Auto-detected incident",
    event,
  }));

  return [...ops, ...audit, ...patrol, ...incidents].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
}

export function getPatrolDashboard(snapshot) {
  const members = new Map(snapshot.intel.personnel.roster.map((member) => [member.memberId, member]));
  const activePatrols = Object.entries(snapshot.activePatrols || {}).map(([key, value]) => ({
    patrolId: key,
    ...value,
  }));
  const recentPatrols = snapshot.patrolLogs.slice(0, 24).map((row) => ({
    ...row,
    member: members.get(row.memberId) || null,
  }));
  const anomalies = recentPatrols.filter((row) => row.effectiveDurationMinutes >= 240 || !row.time?.startUtc || !row.time?.endUtc).slice(0, 8);
  const longestPatrols = [...snapshot.patrolLogs]
    .sort((a, b) => Number(b.effectiveDurationMinutes || 0) - Number(a.effectiveDurationMinutes || 0))
    .slice(0, 8)
    .map((row) => ({
      ...row,
      member: members.get(row.memberId) || null,
    }));
  const recentCorrections = snapshot.mutationAudit
    .filter((row) => String(row.type || "").includes("patrol"))
    .slice(0, 8);

  return {
    activePatrols,
    recentPatrols,
    anomalies,
    longestPatrols,
    recentCorrections,
    patrolLeaderboard: snapshot.patrolLeaderboard.map((row) => ({
      ...row,
      member: members.get(row.memberId) || null,
    })),
    squadronLeaderboard: snapshot.squadronLeaderboard,
  };
}

export function getPatrolDetailData(snapshot, patrolRef) {
  const patrol = snapshot.patrolLogs.find((row) => normalizeLookup(row.patrolId) === normalizeLookup(patrolRef)) || null;
  if (!patrol) return null;
  const member = snapshot.intel.personnel.roster.find((row) => row.memberId === patrol.memberId) || null;
  const auditTrail = snapshot.siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(patrol.patrolId))
    .slice(0, 12);
  const mutationTrail = snapshot.mutationAudit
    .filter((row) => normalizeLookup(row.target) === normalizeLookup(patrol.patrolId))
    .slice(0, 12);
  const notes = snapshot.siteNotes
    .filter((row) => row.targetType === "patrol" && normalizeLookup(row.targetId) === normalizeLookup(patrol.patrolId))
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

export function getPersonnelDashboard(snapshot) {
  const importedNotes = Array.isArray(snapshot.importedNotes) ? snapshot.importedNotes : readJsonl("data/investigations/imported-sheet-notes.jsonl");
  return {
    ...snapshot.intel.personnel,
    importedNotes,
    siteNotes: snapshot.siteNotes.filter((note) => note.targetType === "member"),
  };
}

export function getPersonnelDetailData(snapshot, memberRef) {
  const member = snapshot.intel.personnel.roster.find((row) => normalizeLookup(row.memberId) === normalizeLookup(memberRef)) || null;
  if (!member) return null;
  const auditTrail = snapshot.siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(member.memberId))
    .slice(0, 12);
  const mutationTrail = snapshot.mutationAudit
    .filter((row) => normalizeLookup(row.target) === normalizeLookup(member.displayName) || normalizeLookup(row.target) === normalizeLookup(member.memberId))
    .slice(0, 12);
  const notes = snapshot.siteNotes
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

export function getAdminDashboard(snapshot) {
  const users = (Array.isArray(snapshot.users) ? snapshot.users : readJson("data/auth/users.json", [])).map((user) => {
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
    rules: snapshot.rules || readJson("data/operations/rules.json", {}),
    siteAudit: snapshot.siteAudit,
  };
}

function buildPersonTimeline(snapshot, person) {
  const incidentTimeline = snapshot.incidents
    .filter((incident) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId)))
    .map((incident) => ({
      kind: "incident",
      at: incident.occurredAtUtc || incident.createdAtUtc,
      title: `${String(incident.type || "incident").replaceAll("_", " ")} · ${incident.status || incident.result || "pending"}`,
      summary: incident.rawMessage || incident.targetBaseLabel || "Incident record",
    }));
  const auditTrail = snapshot.siteAudit
    .filter((row) => normalizeLookup(row.targetId) === normalizeLookup(person.personId))
    .map((row) => ({
      kind: "audit",
      at: row.ts,
      title: String(row.action || "site change").replaceAll("_", " "),
      summary: row.reason || row.targetLabel || "Dossier change",
    }));
  const peopleEvents = snapshot.peopleEvents
    .filter((row) => normalizeLookup(row.personId) === normalizeLookup(person.personId))
    .map((row) => ({
      kind: "dossier",
      at: row.ts,
      title: String(row.action || "person event").replaceAll("_", " "),
      summary: row.reason || row.sourceRef?.message || "Dossier event",
    }));
  const patrolTimeline = snapshot.patrolLogs
    .filter((row) => normalizeLookup(row.memberId) === normalizeLookup(person.memberId) || toArray(person.linkedPatrolIds).some((patrolId) => normalizeLookup(patrolId) === normalizeLookup(row.patrolId)))
    .map((row) => ({
      kind: "patrol",
      at: row.time?.sortAnchorUtc || row.loggedAtUtc,
      title: `patrol ${row.patrolNumber || row.patrolId}`,
      summary: `${row.effectiveDurationMinutes || row.durationMinutes || 0} min${row.route ? ` · ${row.route}` : ""}`,
    }));
  const opsTimeline = snapshot.opsEvents
    .filter((event) => normalizeLookup(event.subjectRefs?.memberId) === normalizeLookup(person.memberId))
    .map((event) => ({
      kind: "ops",
      at: event.occurredAtUtc || event.recordedAtUtc,
      title: String(event.eventType || "ops").replaceAll("_", " "),
      summary: event.notes || event.payload?.summary || "Operational event",
    }));
  return [...incidentTimeline, ...auditTrail, ...peopleEvents, ...patrolTimeline, ...opsTimeline].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
}

export function getPeopleDashboard(snapshot) {
  return snapshot.people.map((person) => {
    const livePlayer = snapshot.intel.players.find((row) => normalizeLookup(row.callsign) === normalizeLookup(person.currentCallsign))
      || snapshot.intel.players.find((row) => (person.identity?.geoFsUserIds || []).includes(String(row.userId || "").trim()))
      || null;
    const incidentCount = snapshot.incidents.filter((incident) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId))).length;
    const member = snapshot.intel.personnel.roster.find((row) => normalizeLookup(row.memberId) === normalizeLookup(person.memberId)) || null;
    return {
      ...person,
      shortName: person.referredName || person.nickname || person.displayName || person.currentCallsign || "Unknown",
      member,
      livePlayer,
      incidentCount,
      opponentCount: Array.from(new Set(snapshot.incidents
        .filter((incident) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId)))
        .flatMap((incident) => incident.involvedPeople.map((entry) => entry.personId))
        .filter((personId) => normalizeLookup(personId) !== normalizeLookup(person.personId)))).length,
      alliedCount: Array.from(new Set(snapshot.incidents
        .filter((incident) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId)))
        .flatMap((incident) => incident.involvedPeople.filter((entry) => normalizeTag(entry.forceTag) === normalizeTag(person.currentForceTag)).map((entry) => entry.personId))
        .filter((personId) => normalizeLookup(personId) !== normalizeLookup(person.personId)))).length,
    };
  }).sort((a, b) => String(b.lastSeenAtUtc || "").localeCompare(String(a.lastSeenAtUtc || "")));
}

export function getPersonDetailData(snapshot, personRef) {
  const person = snapshot.people.find((row) => normalizeLookup(row.personId) === normalizeLookup(personRef))
    || getPersonByRef(personRef)
    || null;
  if (!person) return null;
  const memberRefs = [
    person.memberId,
    ...(person.identity?.memberIds || []),
  ].filter(Boolean);
  const member = snapshot.intel.personnel.roster.find((row) => {
    return memberRefs.some((memberId) => normalizeLookup(row.memberId) === normalizeLookup(memberId));
  }) || null;
  const incidents = snapshot.incidents
    .filter((incident) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId)))
    .sort((a, b) => sortNewest(a, b, "occurredAtUtc"));
  const linkedBases = snapshot.intel.bases.filter((base) => (person.linkedBaseIds || []).some((baseId) => normalizeLookup(baseId) === normalizeLookup(base.baseId)));
  const linkedPatrols = snapshot.patrolLogs.filter((row) => normalizeLookup(row.memberId) === normalizeLookup(person.memberId) || (person.linkedPatrolIds || []).some((patrolId) => normalizeLookup(patrolId) === normalizeLookup(row.patrolId)));
  const relatedPeopleIds = Array.from(new Set(incidents.flatMap((incident) => incident.involvedPeople.map((entry) => entry.personId)).filter((personId) => normalizeLookup(personId) !== normalizeLookup(person.personId))));
  const relatedPeople = snapshot.people.filter((row) => relatedPeopleIds.some((personId) => normalizeLookup(personId) === normalizeLookup(row.personId)));
  const combinedHistory = buildPersonTimeline(snapshot, person);

  return {
    person,
    member,
    incidents,
    linkedBases,
    linkedPatrols,
    relatedPeople,
    combinedHistory,
    auditTrail: snapshot.siteAudit.filter((row) => {
      return normalizeLookup(row.targetId) === normalizeLookup(person.personId) || normalizeLookup(row.targetId) === normalizeLookup(person.memberId);
    }).slice(0, 20),
    notes: snapshot.siteNotes.filter((row) => {
      return (row.targetType === "person" || row.targetType === "member") &&
        (normalizeLookup(row.targetId) === normalizeLookup(person.personId) || normalizeLookup(row.targetId) === normalizeLookup(person.memberId));
    }).slice(0, 20),
    lastChanged: combinedHistory[0] || null,
  };
}

export function getValidationDashboard(snapshot) {
  const incidents = snapshot.incidents;
  return {
    summary: snapshot.validation.summary,
    expiringTimers: snapshot.validation.expiringTimers,
    chatInvalid: incidents.filter((incident) => incident.status === "chat-invalid"),
    chatPassNeedsReview: incidents.filter((incident) => incident.status === "chat-pass-needs-review"),
    chatPassStateApplied: incidents.filter((incident) => incident.status === "chat-pass-state-applied"),
    manuallyInvalidated: incidents.filter((incident) => incident.status === "manually-invalidated"),
    manuallyValidated: incidents.filter((incident) => incident.status === "manually-validated"),
    ambiguousTarget: incidents.filter((incident) => incident.status === "ambiguous-target"),
    dependencyBroken: incidents.filter((incident) => incident.status === "dependency-broken"),
    alerts: snapshot.validation.alerts || [],
    incidents,
  };
}

export function getIncidentDetailData(snapshot, incidentRef) {
  const incident = snapshot.incidents.find((row) => normalizeLookup(row.incidentId) === normalizeLookup(incidentRef))
    || getIncidentByRef(incidentRef)
    || null;
  if (!incident) return null;
  const linkedPeople = snapshot.people.filter((person) => incident.involvedPeople.some((entry) => normalizeLookup(entry.personId) === normalizeLookup(person.personId)));
  const linkedBases = snapshot.intel.bases.filter((base) => [incident.targetBaseId, ...(incident.involvedBaseIds || [])].some((baseId) => normalizeLookup(baseId) === normalizeLookup(base.baseId)));
  const linkedForces = snapshot.intel.forces.filter((force) => (incident.involvedForceTags || []).some((tag) => normalizeLookup(tag) === normalizeLookup(force.tag)));
  const downstream = snapshot.incidents.filter((row) => (row.parentIncidentIds || []).some((dependencyId) => normalizeLookup(dependencyId) === normalizeLookup(incident.incidentId)));
  const parents = snapshot.incidents.filter((row) => (incident.parentIncidentIds || []).some((dependencyId) => normalizeLookup(dependencyId) === normalizeLookup(row.incidentId)));
  const notifications = (snapshot.validation.alerts || []).filter((row) => normalizeLookup(row.incidentId) === normalizeLookup(incident.incidentId));
  return {
    incident,
    linkedPeople,
    linkedBases,
    linkedForces,
    downstream,
    parents,
    notifications,
    effectHistory: (incident.stateEffectIds || []).map((effectId) => {
      return (snapshot.validation.effects || []).find((effect) => normalizeLookup(effect.effectId) === normalizeLookup(effectId)) || null;
    }).filter(Boolean),
    sourceMessages: incident.rawSourceRefs || [],
    combinedHistory: [
      ...(incident.auditTrail || []).map((item) => ({
        kind: "incident",
        at: item.ts,
        title: String(item.action || "incident").replaceAll("_", " "),
        summary: item.reason || "Incident change",
      })),
      ...snapshot.incidentEvents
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
