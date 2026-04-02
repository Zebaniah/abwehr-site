"use client";

import Link from "next/link";
import { startTransition, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, GeoJSON, MapContainer, Marker, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import {
  PANEL_LABELS,
  PANEL_ORDER,
  canEditSelection,
  createPanelState,
  focusPanel,
  movePanel,
  selectMapObject,
  setAllPanelsOpen,
  setSelectionEditMode,
  togglePanelCollapsed,
  togglePanelOpen,
} from "../../lib/map-workspace.js";
import { buildTerritoryLookup, resolveTerritoryFromFeature, normalizeCountryLookup } from "../../lib/territory-normalization.js";
import { getMrpPlayerStatus } from "../../lib/mrp-rules.js";

const DARK_TILE_URL = "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png";
const DARK_TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';
const LIVE_REFRESH_MS = 2000;
const STALE_SNAPSHOT_MS = 2 * 60 * 1000;
const FORCED_RELOAD_MS = 10 * 60 * 1000;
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

function formatDetailValue(value) {
  if (value == null || value === "") return "unknown";
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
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
  return {
    kind: "player",
    ref: player.key,
    title: player.callsign,
    lines: [
      { label: "Force", value: `${player.forceTag} · ${player.forceName}` },
      { label: "Aircraft", value: player.aircraft || "unknown" },
      { label: "Altitude", value: `${Math.round(player.altitudeFt || 0)} ft` },
      { label: "Heading", value: `${Math.round(player.heading || 0)}°` },
      { label: "Updated", value: player.updatedAtUtc ? `${formatTimestamp(player.updatedAtUtc)} (${player.freshnessMinutes} min old)` : "unknown" },
      ...(player.member ? [
        { label: "Member", value: `${player.member.rank || ""} ${player.member.displayName}`.trim() },
        { label: "Squadron", value: player.member.squadron || "unassigned" },
        { label: "Specialty", value: player.member.specialty || "unknown" },
      ] : []),
    ],
    dossierRef: player.callsign || player.userId || player.acid,
    relatedItems: [
      ...(player.forceTag ? [{ kind: "force", ref: player.forceTag, label: `${player.forceTag} force` }] : []),
      ...(player.member?.memberId ? [{ kind: "member", ref: player.member.memberId, label: "Linked member" }] : []),
    ],
  };
}

function buildSelectionForMember(member) {
  return {
    kind: "member",
    ref: member.memberId,
    title: member.displayName,
    lines: [
      { label: "Rank", value: member.rank || "unknown" },
      { label: "Squadron", value: member.squadron || "unassigned" },
      { label: "Live callsign", value: member.liveCallsign || member.callsign || "unknown" },
      { label: "Force", value: member.liveForceTag || "unknown" },
      { label: "Patrols", value: `${formatNumber(member.patrolsMonth)} month · ${formatNumber(member.patrolsTotal)} total` },
    ],
    dossierRef: member.liveCallsign || member.callsign || member.memberId,
    relatedItems: member.liveForceTag ? [{ kind: "force", ref: member.liveForceTag, label: `${member.liveForceTag} force` }] : [],
  };
}

function buildSelectionForForce(force) {
  return {
    kind: "force",
    ref: force.tag,
    title: `${force.tag} · ${force.force}`,
    lines: [
      { label: "Pressure", value: force.pressureLevel || "steady" },
      { label: "Players", value: String(force.activePlayers || force.players?.length || 0) },
      { label: "Bases", value: String(force.bases || force.bases?.length || 0) },
      { label: "Territories", value: String(force.territories?.length || 0) },
      { label: "Status", value: force.ownerStatus || "unknown" },
    ],
  };
}

function buildSelectionForBase(base) {
  return {
    kind: "base",
    ref: base.baseId,
    title: `${base.icao} · ${base.name}`,
    lines: [
      { label: "Owner", value: `${base.currentOwnerTag} · ${base.currentOwnerForce}` },
      { label: "Country", value: base.country || "unknown" },
      { label: "Status", value: base.statusText || "unknown" },
      { label: "Runway", value: base.runwayText || "unknown" },
      { label: "Updated", value: formatTimestamp(base.updatedAtUtc) },
    ],
    relatedItems: [
      ...(base.currentOwnerTag ? [{ kind: "force", ref: base.currentOwnerTag, label: `${base.currentOwnerTag} force` }] : []),
      ...(base.country ? [{ kind: "territory", ref: base.country, label: "Territory" }] : []),
    ],
  };
}

function buildSelectionForTerritory(territory) {
  return {
    kind: "territory",
    ref: territory.canonicalCountry || territory.country,
    title: territory.canonicalCountry || territory.country,
    lines: [
      { label: "Owner", value: `${territory.currentOwnerTag} · ${territory.currentOwnerForce}` },
      { label: "Status", value: territory.ownerStatus || "unknown" },
      { label: "Bases", value: String(territory.baseCount || 0) },
      { label: "Sources", value: (territory.sources || []).join(" + ") || "unknown" },
    ],
    relatedItems: territory.currentOwnerTag ? [{ kind: "force", ref: territory.currentOwnerTag, label: `${territory.currentOwnerTag} force` }] : [],
  };
}

function buildSelectionForChat(row) {
  return {
    kind: "chat",
    ref: row.id,
    title: row.callsign || "Chat message",
    lines: [
      { label: "Force", value: `${row.forceTag || "unknown"}${row.forceName ? ` · ${row.forceName}` : ""}` },
      { label: "Message", value: row.message || "No message" },
      { label: "Time", value: formatTimestamp(row.ts) },
      { label: "Aircraft", value: row.aircraft || "unknown" },
      { label: "Linked member", value: row.memberName || "unlinked" },
    ],
    relatedItems: [
      ...(row.forceTag ? [{ kind: "force", ref: row.forceTag, label: `${row.forceTag} force` }] : []),
      ...(row.callsign ? [{ kind: "player", ref: row.callsign, label: "Live callsign" }] : []),
    ],
  };
}

function getBaseIcon(color, selected) {
  const key = `${color || "#8b949e"}:${selected ? "selected" : "normal"}`;
  if (baseIconCache.has(key)) return baseIconCache.get(key);
  const icon = L.divIcon({
    className: "base-marker-shell",
    html: `<span class="base-marker${selected ? " is-selected" : ""}" style="--base-color: ${color || "#8b949e"}"></span>`,
    iconSize: [selected ? 22 : 18, selected ? 22 : 18],
    iconAnchor: [selected ? 11 : 9, selected ? 11 : 9],
  });
  baseIconCache.set(key, icon);
  return icon;
}

function getTerritoryStyle(territory, isHovered, isSelected) {
  if (!territory) {
    return {
      color: "rgba(73, 88, 101, 0.45)",
      weight: 0.7,
      fillColor: "#101920",
      fillOpacity: 0.12,
    };
  }

  const selected = isSelected;
  const hovered = isHovered;
  return {
    color: selected ? "#f0d58d" : hovered ? "#d5e7f6" : territory.color || "#5a6670",
    weight: selected ? 2.2 : hovered ? 1.7 : 1.1,
    fillColor: territory.color || "#30404f",
    fillOpacity: selected ? 0.42 : hovered ? 0.34 : 0.24,
  };
}

function MapInteraction({ onZoomChange, onBackgroundClick }) {
  useMapEvents({
    zoomend(event) {
      onZoomChange(event.target.getZoom());
    },
    click() {
      onBackgroundClick();
    },
  });
  return null;
}

function MapResizeSync({ isFullscreen }) {
  const map = useMap();
  useEffect(() => {
    const timer = setTimeout(() => {
      map.invalidateSize();
    }, 120);
    return () => clearTimeout(timer);
  }, [map, isFullscreen]);
  return null;
}

function MapPaneSetup() {
  const map = useMap();

  useEffect(() => {
    const paneSpecs = [
      ["territoriesPane", 220],
      ["basesPane", 440],
      ["playersPane", 460],
      ["labelsPane", 480],
    ];
    for (const [name, zIndex] of paneSpecs) {
      const pane = map.getPane(name) || map.createPane(name);
      pane.style.zIndex = String(zIndex);
    }
  }, [map]);

  return null;
}

function stopLeafletEvent(event) {
  event?.originalEvent?.stopPropagation?.();
}

function extractCallsignTags(callsign) {
  const tags = [];
  for (const match of String(callsign || "").toUpperCase().matchAll(/\[([A-Z0-9-]{1,16})\]/g)) tags.push(match[1]);
  for (const match of String(callsign || "").toUpperCase().matchAll(/\(([A-Z0-9-]{1,16})\)/g)) tags.push(match[1]);
  return Array.from(new Set(tags));
}

function formatCountdown(value) {
  if (!value) return "no FOB timer";
  const diffMs = new Date(value).getTime() - Date.now();
  if (!Number.isFinite(diffMs)) return "unknown";
  if (diffMs <= 0) return "expired";
  const totalMinutes = Math.round(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function formatHeading(value) {
  const heading = Number(value);
  if (!Number.isFinite(heading)) return "unknown";
  const normalized = ((heading % 360) + 360) % 360;
  return `${Math.round(normalized)}°`;
}

function pointInRing(lon, lat, ring = []) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = Number(ring[i]?.[0]);
    const yi = Number(ring[i]?.[1]);
    const xj = Number(ring[j]?.[0]);
    const yj = Number(ring[j]?.[1]);
    const intersects = ((yi > lat) !== (yj > lat))
      && (lon < ((xj - xi) * (lat - yi)) / ((yj - yi) || Number.EPSILON) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInPolygonGeometry(lon, lat, geometry) {
  if (!geometry) return false;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
  for (const polygon of polygons) {
    if (!polygon?.length) continue;
    if (!pointInRing(lon, lat, polygon[0])) continue;
    const insideHole = polygon.slice(1).some((ring) => pointInRing(lon, lat, ring));
    if (!insideHole) return true;
  }
  return false;
}

function findTerritoryAtPoint(lat, lon, countryGeoJson, territoryLookupState) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !countryGeoJson?.features) return null;
  for (const feature of countryGeoJson.features) {
    if (!pointInPolygonGeometry(lon, lat, feature.geometry)) continue;
    const resolved = resolveTerritoryFromFeature(feature.properties || {}, territoryLookupState);
    if (resolved?.territory) return resolved.territory;
  }
  return null;
}

function findNearestBase(lat, lon, bases = [], forceTag = "") {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const toRad = (value) => (value * Math.PI) / 180;
  const distanceNm = (aLat, aLon, bLat, bLon) => {
    const rKm = 6371;
    const dLat = toRad(bLat - aLat);
    const dLon = toRad(bLon - aLon);
    const q =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
    return rKm * 0.539957 * (2 * Math.atan2(Math.sqrt(q), Math.sqrt(1 - q)));
  };
  return bases
    .filter((base) => !forceTag || base.currentOwnerTag === forceTag)
    .map((base) => ({ ...base, distanceNm: distanceNm(lat, lon, Number(base.lat), Number(base.lon)) }))
    .filter((base) => Number.isFinite(base.distanceNm))
    .sort((a, b) => a.distanceNm - b.distanceNm)[0] || null;
}

function ToolWindow({ panelKey, state, title, onFocus, onToggleCollapse, onClose, onDragStart, className = "", children }) {
  if (!state?.open) return null;
  return (
    <section
      className={`map-tool-window ${className}${state.collapsed ? " is-collapsed" : ""}`.trim()}
      style={{
        zIndex: state.zIndex,
        transform: `translate(${state.offsetX || 0}px, ${state.offsetY || 0}px)`,
      }}
      onMouseDown={() => onFocus(panelKey)}
    >
      <header className="map-tool-head" onPointerDown={(event) => onDragStart(panelKey, event)}>
        <div className="map-tool-title">
          <p className="eyebrow">Map Tool</p>
          <h3>{title}</h3>
        </div>
        <div className="map-tool-actions">
          <button className="tool-action" type="button" onPointerDown={(event) => event.stopPropagation()} onClick={() => onToggleCollapse(panelKey)}>
            {state.collapsed ? "Expand" : "Min"}
          </button>
          <button className="tool-action" type="button" onPointerDown={(event) => event.stopPropagation()} onClick={() => onClose(panelKey)}>
            Close
          </button>
        </div>
      </header>
      {!state.collapsed ? <div className="map-tool-body">{children}</div> : null}
    </section>
  );
}

function PanelToggleBar({ panels, onToggle }) {
  return (
    <div className="panel-toggle-bar">
      {PANEL_ORDER.map((key) => (
        <button
          key={key}
          type="button"
          className={`panel-toggle${panels[key]?.open ? " is-active" : ""}`}
          onClick={() => onToggle(key)}
        >
          {PANEL_LABELS[key]}
        </button>
      ))}
    </div>
  );
}

function LayerToggleBar({ showCountries, showPlayers, showBases, showLabels, showValidOnly, onToggleCountries, onTogglePlayers, onToggleBases, onToggleLabels, onToggleValidOnly, onEnableAll, onDisableAll }) {
  return (
    <div className="panel-toggle-bar">
      <button type="button" className={`panel-toggle${showCountries ? " is-active" : ""}`} onClick={onToggleCountries}>Territories</button>
      <button type="button" className={`panel-toggle${showPlayers ? " is-active" : ""}`} onClick={onTogglePlayers}>Players</button>
      <button type="button" className={`panel-toggle${showBases ? " is-active" : ""}`} onClick={onToggleBases}>Bases</button>
      <button type="button" className={`panel-toggle${showLabels ? " is-active" : ""}`} onClick={onToggleLabels}>Labels</button>
      <button type="button" className={`panel-toggle${showValidOnly ? " is-active" : ""}`} onClick={onToggleValidOnly}>Valid Callsigns Only</button>
      <button type="button" className="panel-toggle" onClick={onEnableAll}>All Layers</button>
      <button type="button" className="panel-toggle" onClick={onDisableAll}>Hide Layers</button>
    </div>
  );
}

function FullscreenCommandBar({ panels, onTogglePanel, onShowAllPanels, onHideAllPanels, ...layerProps }) {
  return (
    <div className="fullscreen-command-bar">
      <div className="fullscreen-command-group">
        <p className="eyebrow">Tools</p>
        <PanelToggleBar panels={panels} onToggle={onTogglePanel} />
        <div className="panel-toggle-bar">
          <button type="button" className="panel-toggle" onClick={onShowAllPanels}>All Panels</button>
          <button type="button" className="panel-toggle" onClick={onHideAllPanels}>Hide Panels</button>
        </div>
      </div>
      <div className="fullscreen-command-group">
        <p className="eyebrow">Layers</p>
        <LayerToggleBar {...layerProps} />
      </div>
    </div>
  );
}

function HoverCard({ card, onClose, onAction, onPinSelection, onMouseEnter, onMouseLeave }) {
  if (!card) return null;

  return (
    <aside
      className={`map-hover-card map-hover-card-${card.kind}`}
      style={{ left: `${card.x}px`, top: `${card.y}px` }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="map-hover-head">
        <div>
          <h4>{card.title}</h4>
          {card.subtitle ? <p>{card.subtitle}</p> : null}
        </div>
        <button className="map-hover-dismiss" type="button" onClick={onClose}>×</button>
      </div>
      {card.lines?.length ? (
        <div className="map-hover-grid">
          {card.lines.map((line) => (
            <div key={`${card.kind}-${card.ref}-${line.label}`} className="map-hover-row">
              <span>{line.label}</span>
              <strong>{line.value}</strong>
            </div>
          ))}
        </div>
      ) : null}
      <div className="map-hover-actions">
        <button className="map-hover-secondary" type="button" onClick={onPinSelection}>
          Inspect
        </button>
        {card.action ? (
          <button className="map-hover-primary" type="button" onClick={onAction}>
            {card.action}
          </button>
        ) : null}
      </div>
    </aside>
  );
}

function SelectionInspector({
  selection,
  selectionDetail,
  selectionState,
  onSetEditMode,
  onSelectRelated,
  baseDraft,
  territoryDraft,
  setBaseDraft,
  setTerritoryDraft,
  onSubmitBaseEdit,
  onSubmitTerritoryEdit,
  isSaving,
}) {
  if (!selection) {
    return <p className="muted">Click a territory, base, callsign, or roster row to inspect it here.</p>;
  }

  const detailData = selectionDetail.data;
  const canEdit = canEditSelection(detailData) && (selection.kind === "base" || selection.kind === "territory");
  const history = detailData?.combinedHistory || [];

  return (
    <div className="map-selection-stack">
      <div className="intel-selection-card">
        <h3>{selection.title}</h3>
        {selection.lines.map((line) => (
          <p key={`${selection.ref}-${line.label}`}>
            <span>{line.label}</span>
            <strong>{line.value}</strong>
          </p>
        ))}
      </div>

      {selection.dossierRef ? (
        <div className="card-actions">
          <Link className="button-link" href={`/people?person=${encodeURIComponent(selection.dossierRef)}`}>
            Open Dossier
          </Link>
        </div>
      ) : null}

      {selection.relatedItems?.length ? (
        <div className="map-related-actions">
          {selection.relatedItems.map((item) => (
            <button key={`${selection.ref}-${item.kind}-${item.ref}`} className="button-link" type="button" onClick={() => onSelectRelated(item)}>
              Inspect {item.label}
            </button>
          ))}
        </div>
      ) : null}

      {selectionDetail.loading ? <p className="muted">Loading inspector…</p> : null}
      {selectionDetail.error ? <p className="form-error">{selectionDetail.error}</p> : null}
      {selectionDetail.message ? <p className="status-text">{selectionDetail.message}</p> : null}

      {selection.kind === "force" && detailData?.force ? (
        <div className="map-inspector-card">
          <div className="map-inspector-head">
            <div>
              <p className="eyebrow">Force Inspector</p>
              <h4>{detailData.force.tag} · {detailData.force.force}</h4>
            </div>
          </div>
          <div className="map-inspector-grid">
            <p><span>Pressure</span><strong>{detailData.force.pressureLevel || "steady"}</strong></p>
            <p><span>Players</span><strong>{detailData.force.players?.length || 0}</strong></p>
            <p><span>Bases</span><strong>{detailData.force.bases?.length || 0}</strong></p>
            <p><span>Territories</span><strong>{detailData.force.territories?.length || 0}</strong></p>
          </div>
        </div>
      ) : null}

      {selection.kind === "chat" ? (
        <div className="map-inspector-card">
          <div className="map-inspector-head">
            <div>
              <p className="eyebrow">Chat Inspector</p>
              <h4>{selection.title}</h4>
            </div>
          </div>
          <div className="map-inspector-grid">
            {selection.lines.map((line) => (
              <p key={`${selection.ref}-chat-${line.label}`}>
                <span>{line.label}</span>
                <strong>{line.value}</strong>
              </p>
            ))}
          </div>
        </div>
      ) : null}

      {selection.kind === "base" && detailData?.base ? (
        <>
          <div className="map-inspector-card">
            <div className="map-inspector-head">
              <div>
                <p className="eyebrow">Base Inspector</p>
                <h4>{detailData.base.icao} · {detailData.base.name}</h4>
              </div>
              {canEdit ? (
                <button className="button button-secondary" type="button" onClick={() => onSetEditMode(!selectionState.editMode)}>
                  {selectionState.editMode ? "Inspect" : "Edit Base"}
                </button>
              ) : null}
            </div>
            <div className="map-inspector-grid">
              <p><span>Owner</span><strong>{detailData.base.currentOwnerTag} · {detailData.base.currentOwnerForce}</strong></p>
              <p><span>Country</span><strong>{detailData.base.country || "unknown"}</strong></p>
              <p><span>Status</span><strong>{detailData.base.statusText || "unknown"}</strong></p>
              <p><span>Runway</span><strong>{detailData.base.runwayText || "unknown"}</strong></p>
            </div>
          </div>

          {selectionState.editMode && canEdit ? (
            <form className="auth-form compact-form" onSubmit={onSubmitBaseEdit}>
              <label className="field">
                <span>Owner Tag</span>
                <select
                  value={baseDraft?.currentOwnerTag || ""}
                  onChange={(event) => setBaseDraft((current) => ({ ...current, currentOwnerTag: event.target.value }))}
                >
                  <option value="">Unknown</option>
                  {(detailData.forceOptions || []).map((force) => (
                    <option key={force.tag} value={force.tag}>
                      {force.tag} · {force.force}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Status Text</span>
                <input
                  value={baseDraft?.statusText || ""}
                  onChange={(event) => setBaseDraft((current) => ({ ...current, statusText: event.target.value }))}
                />
              </label>
              <label className="field">
                <span>Validity</span>
                <select
                  value={baseDraft?.validity || "usable"}
                  onChange={(event) => setBaseDraft((current) => ({ ...current, validity: event.target.value }))}
                >
                  <option value="usable">usable</option>
                  <option value="restricted">restricted</option>
                  <option value="unknown">unknown</option>
                </select>
              </label>
              <label className="intel-toggle">
                <input
                  type="checkbox"
                  checked={Boolean(baseDraft?.isBombed)}
                  onChange={(event) => setBaseDraft((current) => ({ ...current, isBombed: event.target.checked }))}
                />
                Mark bombed
              </label>
              <label className="field">
                <span>FOB Expiry UTC</span>
                <input
                  value={baseDraft?.fobExpiryUtc || ""}
                  onChange={(event) => setBaseDraft((current) => ({ ...current, fobExpiryUtc: event.target.value }))}
                  placeholder="2026-03-31T18:00:00Z"
                />
              </label>
              <label className="field">
                <span>Reason</span>
                <input
                  value={baseDraft?.reason || ""}
                  onChange={(event) => setBaseDraft((current) => ({ ...current, reason: event.target.value }))}
                  required
                />
              </label>
              <button className="button button-primary" type="submit" disabled={isSaving}>
                {isSaving ? "Saving…" : "Apply Base Change"}
              </button>
            </form>
          ) : null}
        </>
      ) : null}

      {selection.kind === "territory" && detailData?.campaign ? (
        <>
          <div className="map-inspector-card">
            <div className="map-inspector-head">
              <div>
                <p className="eyebrow">Territory Inspector</p>
                <h4>{detailData.campaign.country}</h4>
              </div>
              {canEdit ? (
                <button className="button button-secondary" type="button" onClick={() => onSetEditMode(!selectionState.editMode)}>
                  {selectionState.editMode ? "Inspect" : "Edit Territory"}
                </button>
              ) : null}
            </div>
            <div className="map-inspector-grid">
              <p><span>Owner</span><strong>{detailData.campaign.ownerTag} · {detailData.campaign.ownerForce}</strong></p>
              <p><span>Status</span><strong>{detailData.campaign.ownerStatus || "unknown"}</strong></p>
              <p><span>Bases</span><strong>{detailData.campaign.baseCount || 0}</strong></p>
              <p><span>Bombed</span><strong>{detailData.campaign.bombedCount || 0}</strong></p>
            </div>
          </div>

          {selectionState.editMode && canEdit ? (
            <form className="auth-form compact-form" onSubmit={onSubmitTerritoryEdit}>
              <label className="field">
                <span>Owner Tag</span>
                <select
                  value={territoryDraft?.forceTag || ""}
                  onChange={(event) => setTerritoryDraft((current) => ({ ...current, forceTag: event.target.value }))}
                >
                  <option value="">Unknown</option>
                  {(detailData.forceOptions || []).map((force) => (
                    <option key={force.tag} value={force.tag}>
                      {force.tag} · {force.force}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Owner Status</span>
                <select
                  value={territoryDraft?.ownerStatus || "unknown"}
                  onChange={(event) => setTerritoryDraft((current) => ({ ...current, ownerStatus: event.target.value }))}
                >
                  <option value="friendly">friendly</option>
                  <option value="hostile">hostile</option>
                  <option value="unknown">unknown</option>
                </select>
              </label>
              <label className="field">
                <span>Reason</span>
                <input
                  value={territoryDraft?.reason || ""}
                  onChange={(event) => setTerritoryDraft((current) => ({ ...current, reason: event.target.value }))}
                  required
                />
              </label>
              <button className="button button-primary" type="submit" disabled={isSaving}>
                {isSaving ? "Saving…" : "Apply Territory Change"}
              </button>
            </form>
          ) : null}
        </>
      ) : null}

      {history.length ? (
        <div className="map-history-list">
          <p className="eyebrow">Recent History</p>
          {history.slice(0, 6).map((item, index) => (
            <article key={`${item.kind}-${item.at}-${index}`} className="map-mini-feed-row">
              <strong>{item.title}</strong>
              <p>{item.summary}</p>
              <small>{formatTimestamp(item.at)} · {formatDetailValue(item.actor)}</small>
            </article>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function IntelConsoleClient({ initialSnapshot, initialOpsEvents = [], editCapabilities = {} }) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [opsEvents] = useState(initialOpsEvents);
  const [zoom, setZoom] = useState(2);
  const [selectedForce, setSelectedForce] = useState("");
  const [search, setSearch] = useState("");
  const [statusMode, setStatusMode] = useState("all");
  const [showPlayers, setShowPlayers] = useState(true);
  const [showBases, setShowBases] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showCountries, setShowCountries] = useState(true);
  const [showValidCallsignsOnly, setShowValidCallsignsOnly] = useState(false);
  const [panels, setPanels] = useState(() => createPanelState());
  const [countryGeoJson, setCountryGeoJson] = useState(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [selectionState, setSelectionState] = useState({ current: null, editMode: false });
  const [selectionDetail, setSelectionDetail] = useState({ loading: false, error: "", data: null, message: "" });
  const [hoveredTerritory, setHoveredTerritory] = useState(null);
  const [hoverCard, setHoverCard] = useState(null);
  const [baseDraft, setBaseDraft] = useState(null);
  const [territoryDraft, setTerritoryDraft] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const pollRef = useRef(null);
  const mapShellRef = useRef(null);
  const mapViewportRef = useRef(null);
  const dragRef = useRef(null);
  const hoverClearRef = useRef(null);
  const refreshSnapshotRef = useRef(async () => {});
  const staleReloadedRef = useRef(false);
  const selection = selectionState.current;
  const deferredSearch = useDeferredValue(search.trim().toLowerCase());

  refreshSnapshotRef.current = async () => {
    try {
      const response = await fetch(`/api/intel?ts=${Date.now()}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!response.ok) return;
      const next = await response.json();
      startTransition(() => setSnapshot(next));
    } catch {
      // Keep showing the last known snapshot if polling fails.
    }
  };

  useEffect(() => {
    void refreshSnapshotRef.current();
    pollRef.current = setInterval(() => {
      void refreshSnapshotRef.current();
    }, LIVE_REFRESH_MS);
    return () => clearInterval(pollRef.current);
  }, []);

  useEffect(() => {
    function handleWakeRefresh() {
      if (document.visibilityState === "visible") {
        void refreshSnapshotRef.current();
      }
    }

    window.addEventListener("focus", handleWakeRefresh);
    document.addEventListener("visibilitychange", handleWakeRefresh);
    return () => {
      window.removeEventListener("focus", handleWakeRefresh);
      document.removeEventListener("visibilitychange", handleWakeRefresh);
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      const generatedMs = snapshot?.generatedAtUtc ? new Date(snapshot.generatedAtUtc).getTime() : NaN;
      if (!Number.isFinite(generatedMs)) return;
      const ageMs = Date.now() - generatedMs;
      if (ageMs > STALE_SNAPSHOT_MS) {
        void refreshSnapshotRef.current();
      }
      if (ageMs > FORCED_RELOAD_MS && !staleReloadedRef.current) {
        staleReloadedRef.current = true;
        window.location.reload();
      }
    }, 15000);

    return () => clearInterval(timer);
  }, [snapshot?.generatedAtUtc]);

  useEffect(() => {
    let active = true;
    async function loadCountries() {
      try {
        const response = await fetch("/data/countries.geojson", { cache: "force-cache" });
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
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => {
    function handlePointerMove(event) {
      if (!dragRef.current) return;
      const { panelKey, originX, originY, startX, startY } = dragRef.current;
      setPanels((current) => movePanel(current, panelKey, originX + (event.clientX - startX), originY + (event.clientY - startY)));
    }

    function handlePointerUp() {
      dragRef.current = null;
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (hoverClearRef.current) clearTimeout(hoverClearRef.current);
    };
  }, []);

  useEffect(() => {
    if (!showLabels) clearHoverCard();
  }, [showLabels]);

  const trackedTagSet = useMemo(() => {
    return new Set(
      snapshot.forces.flatMap((force) => [
        String(force.tag || "").trim().toUpperCase(),
        ...(Array.isArray(force.aliases) ? force.aliases.map((alias) => String(alias || "").trim().toUpperCase()) : []),
      ]).filter(Boolean)
    );
  }, [snapshot.forces]);

  const playerMrpStatus = useMemo(() => {
    return new Map(snapshot.players.map((player) => [player.key, getMrpPlayerStatus(player, trackedTagSet)]));
  }, [snapshot.players, trackedTagSet]);

  const filteredPlayers = useMemo(() => {
    return snapshot.players.filter((player) => {
      const mrpStatus = playerMrpStatus.get(player.key) || getMrpPlayerStatus(player, trackedTagSet);
      if (showValidCallsignsOnly && !mrpStatus.hasValidCallsign) return false;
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
  }, [snapshot.players, selectedForce, statusMode, deferredSearch, playerMrpStatus, trackedTagSet, showValidCallsignsOnly]);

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
  const visibleBaseMarkers = showBases && zoom >= 4 ? filteredBases : [];
  const liveLinked = filteredRoster.filter((member) => member.isLive);
  const recentOps = opsEvents.slice(0, 8);
  const territoryLookupState = useMemo(() => {
    return buildTerritoryLookup(snapshot.territories?.rows || [], snapshot.territories?.nameOverrides || {});
  }, [snapshot.territories]);
  const peopleIndex = useMemo(() => {
    const byCallsign = new Map();
    const byUserId = new Map();
    const byAcid = new Map();
    const byMemberId = new Map();
    for (const person of snapshot.people || []) {
      const callsigns = [person.currentCallsign, ...(person.callsignHistory || []).map((entry) => entry?.value)];
      for (const value of callsigns) {
        const key = normalizeLookup(value);
        if (key && !byCallsign.has(key)) byCallsign.set(key, person);
      }
      for (const value of person.identity?.geoFsUserIds || []) {
        const key = normalizeLookup(value);
        if (key && !byUserId.has(key)) byUserId.set(key, person);
      }
      for (const value of person.identity?.acidIds || []) {
        const key = normalizeLookup(value);
        if (key && !byAcid.has(key)) byAcid.set(key, person);
      }
      for (const value of [person.memberId, ...(person.identity?.memberIds || [])]) {
        const key = normalizeLookup(value);
        if (key && !byMemberId.has(key)) byMemberId.set(key, person);
      }
    }
    return { byCallsign, byUserId, byAcid, byMemberId };
  }, [snapshot.people]);

  const selectedTerritoryKey = selection?.kind === "territory" ? normalizeCountryLookup(selection.ref) : "";
  const hoveredTerritoryKey = hoveredTerritory ? normalizeCountryLookup(hoveredTerritory.ref) : "";
  const selectedBaseRef = selection?.kind === "base" ? selection.ref : "";

  function buildLocalSelectionDetail(nextSelection) {
    if (!nextSelection) return null;

    if (nextSelection.kind === "base") {
      const base = snapshot.bases.find((row) => normalizeLookup(row.baseId) === normalizeLookup(nextSelection.ref) || normalizeLookup(row.icao) === normalizeLookup(nextSelection.ref)) || null;
      if (!base) return null;
      return {
        base,
        forceOptions: snapshot.forces.map((force) => ({
          tag: force.tag,
          force: force.force,
          ownerStatus: force.ownerStatus || "",
          aliases: Array.isArray(force.aliases) ? force.aliases : [],
        })),
        capabilities: {
          canEdit: Boolean(editCapabilities.canEditBaseState),
        },
        combinedHistory: [],
        lastChanged: null,
      };
    }

    if (nextSelection.kind === "territory") {
      const campaign = snapshot.territories.rows.find((row) => normalizeCountryLookup(row.canonicalCountry || row.country) === normalizeCountryLookup(nextSelection.ref)) || null;
      if (!campaign) return null;
      const bases = snapshot.bases.filter((base) => normalizeCountryLookup(base.country) === normalizeCountryLookup(campaign.canonicalCountry || campaign.country));
      return {
        campaign: {
          country: campaign.canonicalCountry || campaign.country,
          ownerTag: campaign.currentOwnerTag || "",
          ownerForce: campaign.currentOwnerForce || "",
          ownerStatus: campaign.ownerStatus || "unknown",
          baseCount: bases.length,
          bombedCount: bases.filter((base) => base.isBombed).length,
        },
        forceOptions: snapshot.forces.map((force) => ({
          tag: force.tag,
          force: force.force,
          ownerStatus: force.ownerStatus || "",
          aliases: Array.isArray(force.aliases) ? force.aliases : [],
        })),
        capabilities: {
          canEdit: Boolean(editCapabilities.canEditTerritoryState),
        },
        combinedHistory: [],
        lastChanged: null,
      };
    }

    return null;
  }

  async function loadSelectionDetail(nextSelection) {
    if (!nextSelection) {
      setSelectionDetail({ loading: false, error: "", data: null, message: "" });
      return;
    }

    if (nextSelection.kind === "player" || nextSelection.kind === "member" || nextSelection.kind === "chat") {
      setSelectionDetail({ loading: false, error: "", data: nextSelection, message: "" });
      return;
    }

    const fallbackData = buildLocalSelectionDetail(nextSelection);
    setSelectionDetail({ loading: true, error: "", data: fallbackData, message: "" });
    try {
      const path = nextSelection.kind === "base"
        ? `/api/bases/${encodeURIComponent(nextSelection.ref)}`
        : nextSelection.kind === "territory"
          ? `/api/territories/${encodeURIComponent(nextSelection.ref)}`
          : `/api/forces/${encodeURIComponent(nextSelection.ref)}`;
      const response = await fetch(path, {
        cache: "no-store",
        credentials: "same-origin",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setSelectionDetail({ loading: false, error: payload.error || "Failed to load detail.", data: fallbackData, message: "" });
        return;
      }
      setSelectionDetail({ loading: false, error: "", data: payload, message: "" });
    } catch {
      setSelectionDetail({ loading: false, error: "Failed to load detail.", data: fallbackData, message: "" });
    }
  }

  useEffect(() => {
    void loadSelectionDetail(selection);
  }, [selection]);

  useEffect(() => {
    if (!selectionDetail.data?.base) return;
    const base = selectionDetail.data.base;
    setBaseDraft({
      currentOwnerTag: base.currentOwnerTag || "",
      statusText: base.statusText || "",
      validity: base.validity || "usable",
      isBombed: Boolean(base.isBombed),
      fobExpiryUtc: base.fobExpiryUtc || "",
      reason: "",
    });
  }, [selectionDetail.data?.base]);

  useEffect(() => {
    if (!selectionDetail.data?.campaign) return;
    const campaign = selectionDetail.data.campaign;
    setTerritoryDraft({
      forceTag: campaign.ownerTag || "",
      ownerStatus: campaign.ownerStatus || "unknown",
      reason: "",
    });
  }, [selectionDetail.data?.campaign]);

  function updateSelection(nextSelection, options = {}) {
    setSelectionState(setSelectionEditMode(selectMapObject(nextSelection), Boolean(options.editMode)));
    setPanels((current) => focusPanel({
      ...current,
      selection: {
        ...current.selection,
        open: true,
        collapsed: false,
      },
    }, "selection"));
  }

  function clearHoverCard() {
    if (hoverClearRef.current) clearTimeout(hoverClearRef.current);
    hoverClearRef.current = null;
    setHoverCard(null);
  }

  function scheduleHoverCardClear() {
    if (hoverClearRef.current) clearTimeout(hoverClearRef.current);
    hoverClearRef.current = setTimeout(() => {
      setHoverCard((current) => (current?.pinned ? current : null));
      hoverClearRef.current = null;
    }, 140);
  }

  function clearSelection() {
    setSelectionState({ current: null, editMode: false });
    setSelectionDetail({ loading: false, error: "", data: null, message: "" });
    clearHoverCard();
  }

  function handlePanelToggle(panelKey) {
    setPanels((current) => togglePanelOpen(current, panelKey));
  }

  function handleShowAllPanels() {
    setPanels((current) => setAllPanelsOpen(current, true));
  }

  function handleHideAllPanels() {
    setPanels((current) => setAllPanelsOpen(current, false));
  }

  function handlePanelFocus(panelKey) {
    setPanels((current) => focusPanel(current, panelKey));
  }

  function handlePanelCollapse(panelKey) {
    setPanels((current) => togglePanelCollapsed(current, panelKey));
  }

  function handlePanelDragStart(panelKey, event) {
    if (window.innerWidth <= 960 || event.button !== 0) return;
    const panel = panels[panelKey];
    dragRef.current = {
      panelKey,
      startX: event.clientX,
      startY: event.clientY,
      originX: panel?.offsetX || 0,
      originY: panel?.offsetY || 0,
    };
    handlePanelFocus(panelKey);
  }

  async function toggleFullscreen() {
    if (!mapShellRef.current) return;
    if (document.fullscreenElement === mapShellRef.current) {
      await document.exitFullscreen();
      return;
    }
    await mapShellRef.current.requestFullscreen();
  }

  function enableAllLayers() {
    setShowCountries(true);
    setShowPlayers(true);
    setShowBases(true);
    setShowLabels(true);
  }

  function disableAllLayers() {
    setShowCountries(false);
    setShowPlayers(false);
    setShowBases(false);
    setShowLabels(false);
  }

  function selectRelated(item) {
    if (!item) return;
    if (item.kind === "force") {
      const force = snapshot.forces.find((row) => normalizeLookup(row.tag) === normalizeLookup(item.ref) || normalizeLookup(row.force) === normalizeLookup(item.ref));
      if (force) updateSelection(buildSelectionForForce(force));
      return;
    }
    if (item.kind === "territory") {
      const territory = snapshot.territories.rows.find((row) => normalizeCountryLookup(row.canonicalCountry || row.country) === normalizeCountryLookup(item.ref));
      if (territory) updateSelection(buildSelectionForTerritory(territory));
      return;
    }
    if (item.kind === "base") {
      const base = snapshot.bases.find((row) => normalizeLookup(row.baseId) === normalizeLookup(item.ref) || normalizeLookup(row.icao) === normalizeLookup(item.ref));
      if (base) updateSelection(buildSelectionForBase(base));
      return;
    }
    if (item.kind === "member") {
      const member = snapshot.personnel.roster.find((row) => normalizeLookup(row.memberId) === normalizeLookup(item.ref));
      if (member) updateSelection(buildSelectionForMember(member));
      return;
    }
    if (item.kind === "player") {
      const player = snapshot.players.find((row) => normalizeLookup(row.key) === normalizeLookup(item.ref) || normalizeLookup(row.callsign) === normalizeLookup(item.ref));
      if (player) updateSelection(buildSelectionForPlayer(player));
    }
  }

  function setHoverCardFromEvent(event, nextCard) {
    if (hoverClearRef.current) clearTimeout(hoverClearRef.current);
    const viewportRect = mapViewportRef.current?.getBoundingClientRect();
    const sourceEvent = event?.originalEvent || event;
    if (!viewportRect || !sourceEvent) return;
    const rawX = sourceEvent.clientX - viewportRect.left + 16;
    const rawY = sourceEvent.clientY - viewportRect.top - 14;
    const maxX = Math.max(16, viewportRect.width - 336);
    const maxY = Math.max(16, viewportRect.height - 360);
    setHoverCard((current) => {
      if (current?.pinned && current.ref !== nextCard.ref) return current;
      return {
        ...nextCard,
        pinned: current?.pinned && current.ref === nextCard.ref ? true : Boolean(nextCard.pinned),
        x: Math.min(Math.max(16, rawX), maxX),
        y: Math.min(Math.max(16, rawY), maxY),
      };
    });
  }

  function pinHoverCardFromEvent(event, nextCard) {
    if (hoverClearRef.current) clearTimeout(hoverClearRef.current);
    const viewportRect = mapViewportRef.current?.getBoundingClientRect();
    const sourceEvent = event?.originalEvent || event;
    if (!viewportRect || !sourceEvent) return;
    const rawX = sourceEvent.clientX - viewportRect.left + 16;
    const rawY = sourceEvent.clientY - viewportRect.top - 14;
    const maxX = Math.max(16, viewportRect.width - 336);
    const maxY = Math.max(16, viewportRect.height - 360);
    setHoverCard({
      ...nextCard,
      pinned: true,
      x: Math.min(Math.max(16, rawX), maxX),
      y: Math.min(Math.max(16, rawY), maxY),
    });
  }

  function buildHoverCardForTerritory(territory) {
    return {
      kind: "territory",
      ref: territory.canonicalCountry || territory.country,
      title: territory.canonicalCountry || territory.country,
      subtitle: territory.currentOwnerTag ? `${territory.currentOwnerTag} · ${territory.currentOwnerForce || "Unknown force"}` : "Unassigned territory",
      lines: [
        { label: "Owner", value: territory.currentOwnerTag ? `${territory.currentOwnerTag} · ${territory.currentOwnerForce || "Unknown force"}` : "Unknown" },
        { label: "Status", value: territory.ownerStatus || "unknown" },
        { label: "Bases", value: String(territory.baseCount || 0) },
      ],
      action: "Edit Territory",
      selection: buildSelectionForTerritory(territory),
    };
  }

  function buildHoverCardForBase(base) {
    return {
      kind: "base",
      ref: base.baseId,
      title: `${base.icao} · ${base.name}`,
      subtitle: base.country || "Unknown territory",
      lines: [
        { label: "Territory", value: base.country || "unknown" },
        { label: "Owner", value: base.currentOwnerTag ? `${base.currentOwnerTag} · ${base.currentOwnerForce || "Unknown force"}` : "Unknown" },
        { label: "Bombed", value: base.isBombed ? "yes" : "no" },
        { label: "FOB", value: base.fobExpiryUtc ? `active · ${formatCountdown(base.fobExpiryUtc)}` : "not FOB / no timer" },
      ],
      action: "Edit Base",
      selection: buildSelectionForBase(base),
    };
  }

  function buildHoverCardForPlayer(player) {
    const mrpStatus = playerMrpStatus.get(player.key) || getMrpPlayerStatus(player, trackedTagSet);
    const person = peopleIndex.byUserId.get(normalizeLookup(player.userId))
      || peopleIndex.byAcid.get(normalizeLookup(player.acid))
      || peopleIndex.byCallsign.get(normalizeLookup(player.callsign))
      || peopleIndex.byMemberId.get(normalizeLookup(player.member?.memberId))
      || null;
    const territory = findTerritoryAtPoint(player.lat, player.lon, countryGeoJson, territoryLookupState);
    const recentChat = snapshot.chat.filter((row) => {
      return (
        normalizeLookup(row.userId) === normalizeLookup(player.userId)
        || normalizeLookup(row.acid) === normalizeLookup(player.acid)
        || normalizeLookup(row.callsign) === normalizeLookup(player.callsign)
      );
    });
    const recentActionCount = Number(person?.linkedIncidentIds?.length || 0);
    const tags = Array.from(new Set([
      ...extractCallsignTags(player.callsign),
      ...((person?.tagHistory || []).map((entry) => String(entry?.value || "").trim().toUpperCase()).filter(Boolean)),
    ]));
    const likelyDeparture = findNearestBase(player.lat, player.lon, snapshot.bases, player.forceTag) || findNearestBase(player.lat, player.lon, snapshot.bases);
    const connections = [player.userId ? `ID ${player.userId}` : "", player.acid ? `ACID ${player.acid}` : "", player.member?.memberId ? `MEM ${player.member.memberId}` : ""].filter(Boolean).join(" · ");
    const recognizedForce = player.forceTag ? `${player.forceTag} · ${player.forceName || "Unknown force"}` : "unknown";
    const offenses = player.member?.infringements || person?.analytics?.invalidatedActionCount ? `${player.member?.infringements || ""}${player.member?.infringements && person?.analytics?.invalidatedActionCount ? " · " : ""}${person?.analytics?.invalidatedActionCount ? `${person.analytics.invalidatedActionCount} invalidated` : ""}` : "none recorded";
    const recordedName = person?.actualName || person?.referredName || person?.displayName || player.member?.displayName || "";
    const showRecordedName = recordedName && normalizeLookup(recordedName) !== normalizeLookup(player.callsign);
    return {
      kind: "player",
      ref: player.key,
      title: player.callsign,
      subtitle: recognizedForce,
      lines: [
        { label: "Connections", value: connections || "no linked ids" },
        { label: "Tags", value: tags.length ? tags.join(", ") : "none" },
        { label: "Recognized Force", value: recognizedForce },
        { label: "Tracked Tags", value: mrpStatus.trackedTags.length ? mrpStatus.trackedTags.join(", ") : "none tracked" },
        { label: "MRP Aircraft", value: mrpStatus.applicableAircraft ? "yes" : "no" },
        { label: "Offenses", value: offenses },
        ...(showRecordedName ? [{ label: "Recorded Name", value: recordedName }] : []),
        { label: "Territory", value: territory?.canonicalCountry || territory?.country || "unknown" },
        { label: "Aircraft", value: player.aircraft || person?.currentAircraft || "unknown" },
        { label: "Altitude", value: `${Math.round(player.altitudeFt || 0)} ft` },
        { label: "Direction", value: formatHeading(player.heading) },
        { label: "Likely Departure", value: likelyDeparture ? `${likelyDeparture.icao} · ${likelyDeparture.name}` : "unknown" },
        { label: "Chat This Session", value: recentChat.length ? `yes · ${recentChat.length} row${recentChat.length === 1 ? "" : "s"}` : "no" },
        { label: "Validated Actions", value: recentActionCount ? `${recentActionCount}` : "none recorded" },
      ],
      selection: buildSelectionForPlayer(player),
    };
  }

  function pinHoverCardSelection(card, editMode = false) {
    if (!card?.selection) return;
    updateSelection(card.selection, { editMode });
    setHoverCard((current) => (current ? { ...current, pinned: true } : current));
  }

  async function submitBaseEdit(event) {
    event.preventDefault();
    if (!selection || selection.kind !== "base" || !baseDraft) return;
    setIsSaving(true);
    setSelectionDetail((current) => ({ ...current, message: "", error: "" }));
    try {
      const response = await fetch(`/api/bases/${encodeURIComponent(selection.ref)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patch: {
            currentOwnerTag: baseDraft.currentOwnerTag,
            statusText: baseDraft.statusText,
            validity: baseDraft.validity,
            isBombed: baseDraft.isBombed,
            fobExpiryUtc: baseDraft.fobExpiryUtc,
          },
          reason: baseDraft.reason,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setSelectionDetail((current) => ({ ...current, error: payload.error || "Base update failed." }));
        return;
      }
      setSelectionDetail((current) => ({ ...current, message: payload.message || "Base updated." }));
      await refreshSnapshotRef.current();
      await loadSelectionDetail(selection);
      setSelectionState((current) => setSelectionEditMode(current, false));
    } finally {
      setIsSaving(false);
    }
  }

  async function submitTerritoryEdit(event) {
    event.preventDefault();
    if (!selection || selection.kind !== "territory" || !territoryDraft) return;
    setIsSaving(true);
    setSelectionDetail((current) => ({ ...current, message: "", error: "" }));
    try {
      const response = await fetch(`/api/territories/${encodeURIComponent(selection.ref)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patch: {
            forceTag: territoryDraft.forceTag,
            ownerStatus: territoryDraft.ownerStatus,
          },
          reason: territoryDraft.reason,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setSelectionDetail((current) => ({ ...current, error: payload.error || "Territory update failed." }));
        return;
      }
      setSelectionDetail((current) => ({ ...current, message: payload.message || "Territory updated." }));
      await refreshSnapshotRef.current();
      await loadSelectionDetail(selection);
      setSelectionState((current) => setSelectionEditMode(current, false));
    } finally {
      setIsSaving(false);
    }
  }

  const countryLayerKey = [
    snapshot.generatedAtUtc,
    selectedTerritoryKey,
    hoveredTerritoryKey,
    showCountries ? "countries-on" : "countries-off",
  ].join(":");

  return (
    <div className="map-workspace">
      <div className="map-workspace-header panel">
        <div>
          <p className="eyebrow">Primary Command Surface</p>
          <h2>Map Workspace</h2>
          <p className="muted">
            Dark territorial command view with live callsigns, force posture, and direct map-driven edits.
          </p>
        </div>
        <div className="map-workspace-actions">
          <Link className="button button-secondary" href="/intel">
            Intel Summary
          </Link>
          <button className="button button-primary" type="button" onClick={toggleFullscreen}>
            {isFullscreen ? "Exit Fullscreen" : "Fullscreen Map"}
          </button>
        </div>
      </div>

      <PanelToggleBar panels={panels} onToggle={handlePanelToggle} />

      <section ref={mapShellRef} className={`map-command-surface panel${isFullscreen ? " is-fullscreen" : ""}`}>
        {snapshot.liveDelayWarning?.message ? (
          <div className="panel runtime-status-banner">
            <p className="eyebrow">Live Feed Warning</p>
            <strong>{snapshot.liveDelayWarning.message}</strong>
          </div>
        ) : null}
        <div className="map-surface-meta">
          <span className="tag">zoom {zoom.toFixed(0)}</span>
          <span className="tag">{showPlayers ? filteredPlayers.length : 0} live callsigns</span>
          <span className="tag">{visibleBaseMarkers.length} bases visible</span>
          <span className="tag">{snapshot.territories.rows.length} territories tracked</span>
          <span className="tag">{snapshot.live?.sourceLabel || "bot pinger"} · {snapshot.live?.updatedAtUtc ? formatTimestamp(snapshot.live.updatedAtUtc) : "stale source"}</span>
          <span className="tag">{formatTimestamp(snapshot.generatedAtUtc)}</span>
        </div>

        <div className="map-frame">
          <div ref={mapViewportRef} className="map-viewport" onMouseLeave={scheduleHoverCardClear}>
            <MapContainer center={[20, 0]} zoom={2} minZoom={2} className="intel-map" preferCanvas>
              <MapInteraction onZoomChange={setZoom} onBackgroundClick={clearSelection} />
              <MapResizeSync isFullscreen={isFullscreen} />
              <MapPaneSetup />
              <TileLayer attribution={DARK_TILE_ATTRIBUTION} url={DARK_TILE_URL} />

              {showCountries && countryGeoJson ? (
                <GeoJSON
                  key={countryLayerKey}
                  data={countryGeoJson}
                  pane="territoriesPane"
                  style={(feature) => {
                    const resolved = resolveTerritoryFromFeature(feature?.properties || {}, territoryLookupState);
                    const territory = resolved?.territory || null;
                    const territoryKey = territory ? normalizeCountryLookup(territory.canonicalCountry || territory.country) : "";
                    return getTerritoryStyle(
                      territory,
                      Boolean(territoryKey && territoryKey === hoveredTerritoryKey),
                      Boolean(territoryKey && territoryKey === selectedTerritoryKey),
                    );
                  }}
                  onEachFeature={(feature, layer) => {
                    const resolved = resolveTerritoryFromFeature(feature?.properties || {}, territoryLookupState);
                    if (!resolved?.territory) return;
                    const territory = resolved.territory;
                    const label = territory.canonicalCountry || territory.country;
                    layer.on({
                      mouseover(event) {
                        setHoveredTerritory({
                          ref: territory.canonicalCountry || territory.country,
                          label,
                        });
                        layer.bringToFront();
                        setHoverCardFromEvent(event, buildHoverCardForTerritory(territory));
                      },
                      mousemove(event) {
                        setHoverCardFromEvent(event, buildHoverCardForTerritory(territory));
                      },
                      mouseout() {
                        setHoveredTerritory(null);
                        scheduleHoverCardClear();
                      },
                      click(event) {
                        stopLeafletEvent(event);
                        updateSelection(buildSelectionForTerritory(territory));
                        pinHoverCardFromEvent(event, buildHoverCardForTerritory(territory));
                      },
                    });
                  }}
                />
              ) : null}

              {showPlayers ? filteredPlayers.map((player) => {
                const mrpStatus = playerMrpStatus.get(player.key) || getMrpPlayerStatus(player, trackedTagSet);
                return (
                  <CircleMarker
                    key={player.key}
                    center={[player.lat, player.lon]}
                    pane="playersPane"
                    radius={selection?.kind === "player" && selection.ref === player.key ? 9 : player.member ? 7.5 : 6}
                    pathOptions={{
                      color: selection?.kind === "player" && selection.ref === player.key ? "#f0d58d" : "rgba(10, 18, 26, 0.96)",
                      fillColor: mrpStatus.markerColor,
                      fillOpacity: player.member ? 0.92 : 0.78,
                      weight: selection?.kind === "player" && selection.ref === player.key ? 3.5 : player.member ? 2.8 : 2,
                    }}
                    eventHandlers={{
                      mouseover: (event) => {
                        setHoverCardFromEvent(event, buildHoverCardForPlayer(player));
                      },
                      mousemove: (event) => {
                        setHoverCardFromEvent(event, buildHoverCardForPlayer(player));
                      },
                      mouseout: () => {
                        scheduleHoverCardClear();
                      },
                      click: (event) => {
                        stopLeafletEvent(event);
                        updateSelection(buildSelectionForPlayer(player));
                      },
                    }}
                  >
                    <Tooltip permanent pane="labelsPane" direction="top" offset={[0, -10]} className={`intel-hover-tooltip ${mrpStatus.isCompliant ? "is-mrp-valid" : "is-mrp-invalid"}`}>
                      {player.callsign}
                    </Tooltip>
                  </CircleMarker>
                );
              }) : null}

              {visibleBaseMarkers.map((base) => (
                <Marker
                  key={base.baseId}
                  position={[base.lat, base.lon]}
                  pane="basesPane"
                  icon={getBaseIcon(base.color, selectedBaseRef === base.baseId)}
                  eventHandlers={{
                    mouseover: (event) => {
                      setHoverCardFromEvent(event, buildHoverCardForBase(base));
                    },
                    mousemove: (event) => {
                      setHoverCardFromEvent(event, buildHoverCardForBase(base));
                    },
                    mouseout: () => {
                      scheduleHoverCardClear();
                    },
                    click: (event) => {
                      stopLeafletEvent(event);
                      updateSelection(buildSelectionForBase(base));
                      pinHoverCardFromEvent(event, buildHoverCardForBase(base));
                    },
                  }}
                />
              ))}
            </MapContainer>

            <div className="map-overlay-layer">
              <HoverCard
                card={hoverCard}
                onClose={clearHoverCard}
                onPinSelection={() => pinHoverCardSelection(hoverCard, false)}
                onAction={() => pinHoverCardSelection(hoverCard, hoverCard?.kind === "territory" || hoverCard?.kind === "base")}
                onMouseEnter={() => {
                  if (hoverClearRef.current) clearTimeout(hoverClearRef.current);
                }}
                onMouseLeave={scheduleHoverCardClear}
              />
              {isFullscreen ? (
                <FullscreenCommandBar
                  panels={panels}
                  onTogglePanel={handlePanelToggle}
                  onShowAllPanels={handleShowAllPanels}
                  onHideAllPanels={handleHideAllPanels}
                  showCountries={showCountries}
                  showPlayers={showPlayers}
                  showBases={showBases}
                  showLabels={showLabels}
                  showValidOnly={showValidCallsignsOnly}
                  onToggleCountries={() => setShowCountries((value) => !value)}
                  onTogglePlayers={() => setShowPlayers((value) => !value)}
                  onToggleBases={() => setShowBases((value) => !value)}
                  onToggleLabels={() => setShowLabels((value) => !value)}
                  onToggleValidOnly={() => setShowValidCallsignsOnly((value) => !value)}
                  onEnableAll={enableAllLayers}
                  onDisableAll={disableAllLayers}
                />
              ) : null}
              <ToolWindow
                panelKey="snapshot"
                state={panels.snapshot}
                title="Operations Snapshot"
                className="panel-snapshot"
                onFocus={handlePanelFocus}
                onToggleCollapse={handlePanelCollapse}
                onClose={handlePanelToggle}
                onDragStart={handlePanelDragStart}
              >
                <div className="intel-kpis">
                  <div className="summary-item"><span>Tagged players</span><strong>{filteredPlayers.length}</strong></div>
                  <div className="summary-item"><span>Linked live</span><strong>{liveLinked.length}</strong></div>
                  <div className="summary-item"><span>Bases</span><strong>{filteredBases.length}</strong></div>
                  <div className="summary-item"><span>Chat rows</span><strong>{filteredChat.length}</strong></div>
                </div>
                <div className="map-mini-feed">
                  {recentOps.map((event) => (
                    <article key={event.eventId} className="map-mini-feed-row">
                      <strong>{String(event.eventType || "").replaceAll("_", " ")}</strong>
                      <p>{event.subjectRefs?.icao || event.subjectRefs?.country || event.notes || "Operational event"}</p>
                    </article>
                  ))}
                </div>
              </ToolWindow>

              <ToolWindow
                panelKey="controls"
                state={panels.controls}
                title="Display Controls"
                className="panel-controls"
                onFocus={handlePanelFocus}
                onToggleCollapse={handlePanelCollapse}
                onClose={handlePanelToggle}
                onDragStart={handlePanelDragStart}
              >
                <div className="intel-form-grid">
                  <label className="field">
                    <span>Force</span>
                    <select value={selectedForce} onChange={(event) => setSelectedForce(event.target.value)}>
                      {forceOptions.map((option) => (
                        <option key={option.value || "all"} value={option.value}>{option.label}</option>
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
                    <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="callsign, member, base, force" />
                  </label>
                </div>
                <div className="intel-toggle-row">
                  <label className="intel-toggle"><input type="checkbox" checked={showCountries} onChange={() => setShowCountries((value) => !value)} />Territories</label>
                  <label className="intel-toggle"><input type="checkbox" checked={showPlayers} onChange={() => setShowPlayers((value) => !value)} />Players</label>
                  <label className="intel-toggle"><input type="checkbox" checked={showBases} onChange={() => setShowBases((value) => !value)} />Bases</label>
                  <label className="intel-toggle"><input type="checkbox" checked={showLabels} onChange={() => setShowLabels((value) => !value)} />Hover labels</label>
                  <label className="intel-toggle"><input type="checkbox" checked={showValidCallsignsOnly} onChange={() => setShowValidCallsignsOnly((value) => !value)} />Valid callsigns only</label>
                </div>
              </ToolWindow>

              <ToolWindow
                panelKey="forces"
                state={panels.forces}
                title="Force Board"
                className="panel-forces"
                onFocus={handlePanelFocus}
                onToggleCollapse={handlePanelCollapse}
                onClose={handlePanelToggle}
                onDragStart={handlePanelDragStart}
              >
                <div className="intel-force-list">
                  {snapshot.forces.map((force) => (
                    <button
                      key={force.tag}
                      className={`intel-force-card${selectedForce === force.tag ? " is-selected" : ""}`}
                      onClick={() => {
                        setSelectedForce((value) => (value === force.tag ? "" : force.tag));
                        updateSelection(buildSelectionForForce(force));
                      }}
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
              </ToolWindow>

              <ToolWindow
                panelKey="callsigns"
                state={panels.callsigns}
                title="Live Callsigns"
                className="panel-callsigns"
                onFocus={handlePanelFocus}
                onToggleCollapse={handlePanelCollapse}
                onClose={handlePanelToggle}
                onDragStart={handlePanelDragStart}
              >
                <div className="intel-list">
                  {filteredPlayers.slice(0, 36).map((player) => (
                    <button key={player.key} className="intel-list-row" type="button" onClick={() => updateSelection(buildSelectionForPlayer(player))}>
                      <span className="intel-swatch" style={{ background: (playerMrpStatus.get(player.key) || getMrpPlayerStatus(player, trackedTagSet)).markerColor }} />
                      <span className="intel-list-copy">
                        <strong>{player.callsign}</strong>
                        <small>{player.forceTag} · {player.member?.displayName || player.aircraft || "unlinked"}</small>
                      </span>
                      <span className={`intel-pill${(playerMrpStatus.get(player.key) || getMrpPlayerStatus(player, trackedTagSet)).isCompliant ? " is-positive" : " is-negative"}`}>
                        {(playerMrpStatus.get(player.key) || getMrpPlayerStatus(player, trackedTagSet)).pillLabel}
                      </span>
                    </button>
                  ))}
                </div>
              </ToolWindow>

              <ToolWindow
                panelKey="roster"
                state={panels.roster}
                title="Roster Presence"
                className="panel-roster"
                onFocus={handlePanelFocus}
                onToggleCollapse={handlePanelCollapse}
                onClose={handlePanelToggle}
                onDragStart={handlePanelDragStart}
              >
                <div className="intel-list">
                  {liveLinked.slice(0, 30).map((member) => (
                    <button key={member.memberId} className="intel-list-row" type="button" onClick={() => updateSelection(buildSelectionForMember(member))}>
                      <span className="intel-swatch" style={{ background: "#8ddf96" }} />
                      <span className="intel-list-copy">
                        <strong>{member.displayName}</strong>
                        <small>{member.liveCallsign || member.callsign || "no callsign"}</small>
                      </span>
                    </button>
                  ))}
                  {!liveLinked.length ? <p className="muted">No current live players match the linked roster.</p> : null}
                </div>
              </ToolWindow>

              <ToolWindow
                panelKey="chat"
                state={panels.chat}
                title="Chat"
                className="panel-chat"
                onFocus={handlePanelFocus}
                onToggleCollapse={handlePanelCollapse}
                onClose={handlePanelToggle}
                onDragStart={handlePanelDragStart}
              >
                <div className="intel-chat-feed">
                  {filteredChat.slice(0, 24).map((row) => (
                    <button key={row.id} className="intel-chat-row is-interactive" type="button" onClick={() => updateSelection(buildSelectionForChat(row))}>
                      <div className="intel-chat-head">
                        <span className="intel-swatch" style={{ background: row.forceColor }} />
                        <strong>{row.callsign || "Unknown"}</strong>
                        <small>{formatTimestamp(row.ts)}</small>
                      </div>
                      <p>{row.message || "No message"}</p>
                      {row.memberName ? <span className="intel-chat-foot">Linked member: {row.memberName}</span> : null}
                    </button>
                  ))}
                </div>
              </ToolWindow>

              <ToolWindow
                panelKey="selection"
                state={panels.selection}
                title="Selection"
                className="panel-selection"
                onFocus={handlePanelFocus}
                onToggleCollapse={handlePanelCollapse}
                onClose={handlePanelToggle}
                onDragStart={handlePanelDragStart}
              >
                <SelectionInspector
                  selection={selection}
                  selectionDetail={selectionDetail}
                  selectionState={selectionState}
                  onSetEditMode={(enabled) => setSelectionState((current) => setSelectionEditMode(current, enabled))}
                  onSelectRelated={selectRelated}
                  baseDraft={baseDraft}
                  territoryDraft={territoryDraft}
                  setBaseDraft={setBaseDraft}
                  setTerritoryDraft={setTerritoryDraft}
                  onSubmitBaseEdit={submitBaseEdit}
                  onSubmitTerritoryEdit={submitTerritoryEdit}
                  isSaving={isSaving}
                />
              </ToolWindow>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
