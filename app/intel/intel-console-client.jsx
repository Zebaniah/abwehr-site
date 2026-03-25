"use client";

import Link from "next/link";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, GeoJSON, MapContainer, Marker, TileLayer, Tooltip, useMapEvents } from "react-leaflet";
import L from "leaflet";

const baseIconCache = new Map();

function formatTimestamp(value) {
  if (!value) return "unknown";
  try {
    return new Date(value).toLocaleString();
  } catch {
    return String(value);
  }
}

function formatNumber(value) {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num.toFixed(num % 1 === 0 ? 0 : 1) : "0";
}

function normalizeLookup(value) {
  return String(value || "").trim().toLowerCase();
}

function getFeatureCountryName(properties) {
  return String(
    properties?.ADMIN ||
    properties?.name ||
    properties?.NAME ||
    properties?.COUNTRY ||
    properties?.country ||
    properties?.SOVEREIGNT ||
    properties?.sovereignt ||
    ""
  ).trim();
}

function createBaseIcon(color) {
  const key = color || "#8b949e";
  if (baseIconCache.has(key)) return baseIconCache.get(key);
  const icon = L.divIcon({
    className: "base-marker-shell",
    html: `<span class="base-marker" style="--base-color: ${key}"></span>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
  baseIconCache.set(key, icon);
  return icon;
}

function MapInteraction({ onZoomChange }) {
  useMapEvents({
    zoomend(event) {
      onZoomChange(event.target.getZoom());
    },
  });
  return null;
}

function buildForceOptions(forces) {
  return [{ value: "", label: "All forces" }, ...forces.map((force) => ({
    value: force.tag,
    label: `${force.tag} · ${force.force}`,
  }))];
}

function matchesStatus(entity, statusMode) {
  if (statusMode === "all") return true;
  const status = String(entity.ownerStatus || "").toLowerCase();
  if (statusMode === "friendly") return status === "friendly";
  if (statusMode === "hostile") return status === "hostile";
  return !status || status === "unknown";
}

function buildSelectionForPlayer(player) {
  const lines = [
    { label: "Force", value: `${player.forceTag} · ${player.forceName}` },
    { label: "Aircraft", value: player.aircraft || "unknown" },
    { label: "Altitude", value: `${Math.round(player.altitudeFt || 0)} ft` },
    { label: "Heading", value: `${Math.round(player.heading || 0)}°` },
    { label: "Updated", value: player.updatedAtUtc ? `${formatTimestamp(player.updatedAtUtc)} (${player.freshnessMinutes} min old)` : "unknown" },
  ];
  if (player.member) {
    lines.push(
      { label: "Member", value: `${player.member.rank || ""} ${player.member.displayName}`.trim() },
      { label: "Squadron", value: player.member.squadron || "unassigned" },
      { label: "Specialty", value: player.member.specialty || "unknown" },
      { label: "Roster", value: [player.member.inForce ? "in force" : "not in force", player.member.onHours ? "on-hours" : "off-hours"].join(" · ") },
    );
    if (player.member.infringements) lines.push({ label: "Infringement", value: player.member.infringements });
    if (player.member.dueForPromotion && String(player.member.dueForPromotion).toLowerCase() !== "no") {
      lines.push({ label: "Promotion", value: player.member.dueForPromotion });
    }
  }
  return { title: player.callsign, lines };
}

function buildSelectionForBase(base) {
  return {
    title: `${base.icao} · ${base.name}`,
    lines: [
      { label: "Owner", value: `${base.currentOwnerTag} · ${base.currentOwnerForce}` },
      { label: "Country", value: base.country || "unknown" },
      { label: "Status", value: base.statusText || "unknown" },
      { label: "Runway", value: base.runwayText || "unknown" },
      { label: "Updated", value: formatTimestamp(base.updatedAtUtc) },
    ],
  };
}

export default function IntelConsoleClient({ initialSnapshot }) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [zoom, setZoom] = useState(2);
  const [selectedForce, setSelectedForce] = useState("");
  const [search, setSearch] = useState("");
  const [statusMode, setStatusMode] = useState("all");
  const [showPlayers, setShowPlayers] = useState(true);
  const [showBases, setShowBases] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [selectedEntity, setSelectedEntity] = useState(null);
  const [showCountries, setShowCountries] = useState(true);
  const [countryGeoJson, setCountryGeoJson] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const pollRef = useRef(null);
  const mapShellRef = useRef(null);
  const deferredSearch = useDeferredValue(search.trim().toLowerCase());

  useEffect(() => {
    async function refresh() {
      try {
        const response = await fetch(`/api/intel?ts=${Date.now()}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!response.ok) return;
        const next = await response.json();
        setSnapshot(next);
      } catch {
        // Keep showing the last good snapshot if a poll fails.
      }
    }

    void refresh();
    pollRef.current = setInterval(() => {
      void refresh();
    }, 15000);

    return () => clearInterval(pollRef.current);
  }, []);

  useEffect(() => {
    let active = true;
    async function loadCountries() {
      try {
        const response = await fetch("/data/countries.geojson", {
          cache: "force-cache",
        });
        if (!response.ok) return;
        const payload = await response.json();
        if (active) setCountryGeoJson(payload);
      } catch {
        if (active) setCountryGeoJson(null);
      }
    }
    void loadCountries();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    function handleFullscreenChange() {
      setIsFullscreen(document.fullscreenElement === mapShellRef.current);
    }
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
    };
  }, []);

  const filteredPlayers = useMemo(() => {
    return snapshot.players.filter((player) => {
      if (selectedForce && player.forceTag !== selectedForce) return false;
      if (!matchesStatus(player, statusMode)) return false;
      if (!deferredSearch) return true;
      return [
        player.callsign,
        player.forceTag,
        player.forceName,
        player.aircraft,
        player.member?.displayName,
        player.member?.squadron,
      ].some((value) => String(value || "").toLowerCase().includes(deferredSearch));
    });
  }, [snapshot.players, selectedForce, statusMode, deferredSearch]);

  const filteredBases = useMemo(() => {
    return snapshot.bases.filter((base) => {
      if (selectedForce && base.currentOwnerTag !== selectedForce) return false;
      if (!matchesStatus(base, statusMode)) return false;
      if (!deferredSearch) return true;
      return [
        base.icao,
        base.name,
        base.country,
        base.currentOwnerTag,
        base.currentOwnerForce,
      ].some((value) => String(value || "").toLowerCase().includes(deferredSearch));
    });
  }, [snapshot.bases, selectedForce, statusMode, deferredSearch]);

  const filteredChat = useMemo(() => {
    return snapshot.chat.filter((row) => {
      if (selectedForce && row.forceTag !== selectedForce) return false;
      if (!deferredSearch) return true;
      return [
        row.callsign,
        row.message,
        row.forceTag,
        row.forceName,
        row.memberName,
      ].some((value) => String(value || "").toLowerCase().includes(deferredSearch));
    });
  }, [snapshot.chat, selectedForce, deferredSearch]);

  const filteredRoster = useMemo(() => {
    return snapshot.personnel.roster.filter((member) => {
      if (!deferredSearch) return true;
      return [
        member.displayName,
        member.rank,
        member.squadron,
        member.specialty,
        member.callsign,
        member.liveCallsign,
      ].some((value) => String(value || "").toLowerCase().includes(deferredSearch));
    });
  }, [snapshot.personnel.roster, deferredSearch]);

  const forceOptions = useMemo(() => buildForceOptions(snapshot.forces), [snapshot.forces]);
  const visibleBaseMarkers = showBases && zoom >= 5 ? filteredBases : [];
  const liveLinked = filteredRoster.filter((member) => member.isLive);
  const spotlightMembers = [
    ...snapshot.personnel.incidents.map((member) => ({ ...member, boardType: "incident" })),
    ...snapshot.personnel.promotionQueue.map((member) => ({ ...member, boardType: "promotion" })),
  ].slice(0, 12);
  const territoryOverrides = snapshot.territories?.nameOverrides || {};
  const territoryByCountry = useMemo(() => {
    const map = new Map();
    for (const territory of snapshot.territories?.rows || []) {
      map.set(normalizeLookup(territory.country), territory);
    }
    for (const [geoName, dataName] of Object.entries(territoryOverrides)) {
      const territory = map.get(normalizeLookup(dataName));
      if (territory) map.set(normalizeLookup(geoName), territory);
    }
    return map;
  }, [snapshot.territories, territoryOverrides]);

  const countryLayer = useMemo(() => {
    if (!countryGeoJson) return null;
    return {
      data: countryGeoJson,
      style(feature) {
        const territory = territoryByCountry.get(normalizeLookup(getFeatureCountryName(feature?.properties)));
        return {
          color: territory?.color || "rgba(125, 164, 188, 0.18)",
          weight: territory ? 1.15 : 0.6,
          fillColor: territory?.color || "#18222b",
          fillOpacity: territory ? 0.26 : 0.05,
        };
      },
      onEachFeature(feature, layer) {
        const territory = territoryByCountry.get(normalizeLookup(getFeatureCountryName(feature?.properties)));
        if (!territory) return;
        layer.on({
          click() {
            setSelectedEntity({
              title: territory.country,
              lines: [
                { label: "Owner", value: `${territory.currentOwnerTag} · ${territory.currentOwnerForce}` },
                { label: "Status", value: territory.ownerStatus || "unknown" },
                { label: "Bases", value: String(territory.baseCount || 0) },
                { label: "Sources", value: territory.sources.join(" + ") },
              ],
            });
          },
        });
      },
    };
  }, [countryGeoJson, territoryByCountry]);

  async function toggleFullscreen() {
    if (!mapShellRef.current) return;
    if (document.fullscreenElement === mapShellRef.current) {
      await document.exitFullscreen();
      return;
    }
    await mapShellRef.current.requestFullscreen();
  }

  return (
    <div className="intel-console">
      <aside className="intel-panel intel-panel-left">
        <div className="intel-panel-block">
          <p className="eyebrow">Operations Snapshot</p>
          <h2>Abwehr theater board</h2>
          <div className="intel-kpis">
            <div className="summary-item">
              <span>Tagged players</span>
              <strong>{filteredPlayers.length}</strong>
            </div>
            <div className="summary-item">
              <span>Linked live</span>
              <strong>{liveLinked.length}</strong>
            </div>
            <div className="summary-item">
              <span>Bases</span>
              <strong>{filteredBases.length}</strong>
            </div>
            <div className="summary-item">
              <span>Feed</span>
              <strong>{formatTimestamp(snapshot.generatedAtUtc)}</strong>
            </div>
          </div>
        </div>

        <div className="intel-panel-block">
          <p className="eyebrow">Display Controls</p>
          <div className="intel-form-grid">
            <label className="field">
              <span>Force</span>
              <select value={selectedForce} onChange={(event) => setSelectedForce(event.target.value)}>
                {forceOptions.map((option) => (
                  <option key={option.value || "all"} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Filter</span>
              <select value={statusMode} onChange={(event) => setStatusMode(event.target.value)}>
                <option value="all">All statuses</option>
                <option value="friendly">Friendly only</option>
                <option value="hostile">Hostile only</option>
                <option value="unknown">Unknown only</option>
              </select>
            </label>
            <label className="field field-full">
              <span>Search</span>
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="callsign, member, base, force"
              />
            </label>
          </div>
          <div className="intel-toggle-row">
            <label className="intel-toggle"><input type="checkbox" checked={showCountries} onChange={() => setShowCountries((value) => !value)} />Countries</label>
            <label className="intel-toggle"><input type="checkbox" checked={showPlayers} onChange={() => setShowPlayers((value) => !value)} />Players</label>
            <label className="intel-toggle"><input type="checkbox" checked={showBases} onChange={() => setShowBases((value) => !value)} />Bases</label>
            <label className="intel-toggle"><input type="checkbox" checked={showLabels} onChange={() => setShowLabels((value) => !value)} />Labels</label>
          </div>
          <p className="intel-note">
            Bases stay hidden until zoom level 5 so the world view stays readable. Live callsigns remain visible at all zooms.
          </p>
        </div>

        <div className="intel-panel-block">
          <p className="eyebrow">Force Board</p>
          <div className="intel-force-list">
            {snapshot.forces.map((force) => (
              <button
                key={force.tag}
                className={`intel-force-card${selectedForce === force.tag ? " is-selected" : ""}`}
                onClick={() => setSelectedForce((value) => (value === force.tag ? "" : force.tag))}
                type="button"
              >
                <span className="intel-swatch" style={{ background: force.color }} />
                <span className="intel-force-copy">
                  <strong>{force.tag}</strong>
                  <small>{force.force}</small>
                </span>
                <span className="intel-force-meta">{force.activePlayers} airborne · {force.bases} bases</span>
              </button>
            ))}
          </div>
        </div>

        <div className="intel-panel-block">
          <p className="eyebrow">Roster Board</p>
          <div className="intel-kpis intel-kpis-compact">
            <div className="summary-item">
              <span>In force</span>
              <strong>{snapshot.personnel.summary.inForce}</strong>
            </div>
            <div className="summary-item">
              <span>On-hours</span>
              <strong>{snapshot.personnel.summary.onHours}</strong>
            </div>
            <div className="summary-item">
              <span>Promotion queue</span>
              <strong>{snapshot.personnel.summary.promotionQueue}</strong>
            </div>
            <div className="summary-item">
              <span>Incidents</span>
              <strong>{snapshot.personnel.summary.incidents}</strong>
            </div>
          </div>
        </div>

        <div className="intel-panel-block">
          <p className="eyebrow">Selection</p>
          {selectedEntity ? (
            <div className="intel-selection-card">
              <h3>{selectedEntity.title}</h3>
              {selectedEntity.lines.map((line) => (
                <p key={`${selectedEntity.title}-${line.label}`}>
                  <span>{line.label}</span>
                  <strong>{line.value}</strong>
                </p>
              ))}
            </div>
          ) : (
            <p className="muted">Click a player marker, base marker, or roster row to inspect it here.</p>
          )}
        </div>
      </aside>

      <section ref={mapShellRef} className={`intel-map-shell${isFullscreen ? " is-fullscreen" : ""}`}>
        <div className="intel-map-header">
          <div>
            <p className="eyebrow">Live Theater Map</p>
            <h3>Tagged forces, interactive bases, and roster-linked callsigns</h3>
          </div>
          <div className="tag-row">
            <button className="button button-secondary" type="button" onClick={toggleFullscreen}>
              {isFullscreen ? "Exit Fullscreen" : "Fullscreen Map"}
            </button>
            <span className="tag">zoom {zoom.toFixed(0)}</span>
            <span className="tag">{showPlayers ? filteredPlayers.length : 0} callsigns shown</span>
            <span className="tag">{visibleBaseMarkers.length} bases shown</span>
            <span className="tag">{liveLinked.length} roster matches</span>
          </div>
        </div>
        <div className="intel-map-frame">
          <MapContainer center={[20, 0]} zoom={2} minZoom={2} className="intel-map" preferCanvas>
            <MapInteraction onZoomChange={setZoom} />
            <TileLayer
              attribution="&copy; OpenStreetMap contributors"
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {showCountries && countryLayer ? (
              <GeoJSON
                key={`countries-${snapshot.generatedAtUtc}`}
                data={countryLayer.data}
                style={countryLayer.style}
                onEachFeature={countryLayer.onEachFeature}
              />
            ) : null}

            {showPlayers ? filteredPlayers.map((player) => (
              <CircleMarker
                key={player.key}
                center={[player.lat, player.lon]}
                radius={player.member ? 8 : 6}
                pathOptions={{
                  color: player.forceColor,
                  fillColor: player.forceColor,
                  fillOpacity: player.member ? 0.9 : 0.72,
                  weight: player.member ? 3 : 2,
                }}
                eventHandlers={{
                  click: () => setSelectedEntity(buildSelectionForPlayer(player)),
                }}
              >
                {showLabels ? <Tooltip permanent direction="top" offset={[0, -10]} className="intel-tooltip">{player.callsign}</Tooltip> : null}
              </CircleMarker>
            )) : null}

            {visibleBaseMarkers.map((base) => (
              <Marker
                key={base.baseId}
                position={[base.lat, base.lon]}
                icon={createBaseIcon(base.color)}
                eventHandlers={{
                  click: () => setSelectedEntity(buildSelectionForBase(base)),
                }}
              >
                {showLabels && zoom >= 6 ? <Tooltip direction="top" offset={[0, -10]} className="intel-tooltip">{base.icao}</Tooltip> : null}
              </Marker>
            ))}
          </MapContainer>
        </div>
      </section>

      <aside className="intel-panel intel-panel-right">
        <div className="intel-panel-block">
          <p className="eyebrow">Live Callsigns</p>
          <div className="intel-list">
            {filteredPlayers.slice(0, 80).map((player) => (
              <button
                key={player.key}
                className="intel-list-row"
                type="button"
                onClick={() => setSelectedEntity(buildSelectionForPlayer(player))}
              >
                <span className="intel-swatch" style={{ background: player.forceColor }} />
                <span className="intel-list-copy">
                  <strong>{player.callsign}</strong>
                  <small>{player.forceTag} · {player.member?.displayName || player.aircraft || "unlinked"}</small>
                </span>
                <span className={`intel-pill${player.member ? " is-positive" : ""}`}>{player.member ? "linked" : "open"}</span>
              </button>
            ))}
            {filteredPlayers.slice(0, 8).map((player) => (
              <Link key={`${player.key}-dossier`} className="button-link" href={`/people?person=${encodeURIComponent(player.callsign)}`}>Open dossier for {player.callsign}</Link>
            ))}
          </div>
        </div>

        <div className="intel-panel-block">
          <p className="eyebrow">Command Watchlist</p>
          <div className="intel-list">
            {spotlightMembers.map((member) => (
              <button
                key={`${member.boardType}-${member.memberId}`}
                className="intel-list-row"
                type="button"
                onClick={() => setSelectedEntity({
                  title: member.displayName,
                  lines: [
                    { label: "Rank", value: member.rank || "unknown" },
                    { label: "Squadron", value: member.squadron || "unassigned" },
                    { label: "Specialty", value: member.specialty || "unknown" },
                    { label: "Patrols", value: `${formatNumber(member.patrolsMonth)} month · ${formatNumber(member.patrolsTotal)} total` },
                    { label: "Status", value: [member.inForce ? "in force" : "out", member.onLeave ? "leave" : "active", member.onHours ? "on-hours" : "off-hours"].join(" · ") },
                    ...(member.dueForPromotion && String(member.dueForPromotion).toLowerCase() !== "no" ? [{ label: "Promotion", value: member.dueForPromotion }] : []),
                    ...(member.infringements ? [{ label: "Infringement", value: member.infringements }] : []),
                  ],
                })}
              >
                <span className={`intel-pill${member.boardType === "incident" ? " is-danger" : " is-warn"}`}>
                  {member.boardType}
                </span>
                <span className="intel-list-copy">
                  <strong>{member.displayName}</strong>
                  <small>{member.rank || "unknown"} · {member.squadron || "unassigned"}</small>
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="intel-panel-block">
          <p className="eyebrow">Roster Presence</p>
          <div className="intel-list">
            {liveLinked.slice(0, 40).map((member) => (
              <button
                key={member.memberId}
                className="intel-list-row"
                type="button"
                onClick={() => setSelectedEntity({
                  title: member.displayName,
                  lines: [
                    { label: "Rank", value: member.rank || "unknown" },
                    { label: "Squadron", value: member.squadron || "unassigned" },
                    { label: "Live callsign", value: member.liveCallsign || "unknown" },
                    { label: "Force", value: member.liveForceTag || "unknown" },
                    { label: "Patrols", value: `${formatNumber(member.patrolsMonth)} month · ${formatNumber(member.patrolsTotal)} total` },
                  ],
                })}
              >
                <span className="intel-swatch" style={{ background: "#8ddf96" }} />
                <span className="intel-list-copy">
                  <strong>{member.displayName}</strong>
                  <small>{member.liveCallsign || member.callsign || "no callsign"} </small>
                </span>
              </button>
            ))}
            {liveLinked.slice(0, 8).map((member) => (
              <Link key={`${member.memberId}-person`} className="button-link" href={`/people?person=${encodeURIComponent(member.liveCallsign || member.callsign || member.memberId)}`}>Open dossier for {member.displayName}</Link>
            ))}
            {!liveLinked.length ? <p className="muted">No current live players match the roster identities in the feed.</p> : null}
          </div>
        </div>

        <div className="intel-panel-block">
          <p className="eyebrow">Chat Feed</p>
          <div className="intel-chat-feed">
            {filteredChat.slice(0, 80).map((row) => (
              <article key={row.id} className="intel-chat-row">
                <div className="intel-chat-head">
                  <span className="intel-swatch" style={{ background: row.forceColor }} />
                  <strong>{row.callsign || "Unknown"}</strong>
                  <small>{formatTimestamp(row.ts)}</small>
                </div>
                <p>{row.message || "No message"}</p>
                {row.memberName ? <span className="intel-chat-foot">Linked member: {row.memberName}</span> : null}
                <div className="card-actions">
                  <Link className="button-link" href={`/people?person=${encodeURIComponent(row.callsign || row.userId || row.acid)}`}>Open dossier</Link>
                  <Link className="button-link" href="/validation">Validation queue</Link>
                </div>
              </article>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
