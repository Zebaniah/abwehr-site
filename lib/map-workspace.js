export const PANEL_ORDER = ["snapshot", "controls", "forces", "callsigns", "roster", "chat", "selection"];

export const PANEL_LABELS = {
  snapshot: "Operations Snapshot",
  controls: "Display Controls",
  forces: "Force Board",
  callsigns: "Live Callsigns",
  roster: "Roster Presence",
  chat: "Chat",
  selection: "Selection",
};

export const DEFAULT_PANEL_LAYOUT = {
  snapshot: { open: true, collapsed: false, zIndex: 10, offsetX: 0, offsetY: 0 },
  controls: { open: true, collapsed: false, zIndex: 11, offsetX: 0, offsetY: 0 },
  forces: { open: true, collapsed: false, zIndex: 12, offsetX: 0, offsetY: 0 },
  callsigns: { open: true, collapsed: false, zIndex: 13, offsetX: 0, offsetY: 0 },
  roster: { open: true, collapsed: false, zIndex: 14, offsetX: 0, offsetY: 0 },
  chat: { open: false, collapsed: false, zIndex: 15, offsetX: 0, offsetY: 0 },
  selection: { open: true, collapsed: false, zIndex: 16, offsetX: 0, offsetY: 0 },
};

export function createPanelState() {
  return PANEL_ORDER.reduce((state, key) => {
    state[key] = { ...DEFAULT_PANEL_LAYOUT[key] };
    return state;
  }, {});
}

function nextTopZIndex(state) {
  return Math.max(...Object.values(state).map((panel) => panel.zIndex || 0), 9) + 1;
}

export function focusPanel(state, panelKey) {
  if (!state?.[panelKey]) return state;
  return {
    ...state,
    [panelKey]: {
      ...state[panelKey],
      zIndex: nextTopZIndex(state),
    },
  };
}

export function togglePanelOpen(state, panelKey) {
  if (!state?.[panelKey]) return state;
  const nextOpen = !state[panelKey].open;
  const nextState = {
    ...state,
    [panelKey]: {
      ...state[panelKey],
      open: nextOpen,
      collapsed: nextOpen ? state[panelKey].collapsed : false,
    },
  };
  return nextOpen ? focusPanel(nextState, panelKey) : nextState;
}

export function togglePanelCollapsed(state, panelKey) {
  if (!state?.[panelKey]) return state;
  const nextState = {
    ...state,
    [panelKey]: {
      ...state[panelKey],
      open: true,
      collapsed: !state[panelKey].collapsed,
    },
  };
  return focusPanel(nextState, panelKey);
}

export function movePanel(state, panelKey, offsetX, offsetY) {
  if (!state?.[panelKey]) return state;
  return {
    ...state,
    [panelKey]: {
      ...state[panelKey],
      offsetX: Number.isFinite(offsetX) ? offsetX : state[panelKey].offsetX || 0,
      offsetY: Number.isFinite(offsetY) ? offsetY : state[panelKey].offsetY || 0,
    },
  };
}

export function setAllPanelsOpen(state, isOpen) {
  return PANEL_ORDER.reduce((next, key) => {
    next[key] = {
      ...state[key],
      open: Boolean(isOpen),
      collapsed: false,
    };
    return next;
  }, {});
}

export function selectMapObject(selection) {
  return {
    current: selection,
    editMode: false,
  };
}

export function setSelectionEditMode(currentState, enabled) {
  return {
    current: currentState?.current || null,
    editMode: Boolean(enabled && currentState?.current),
  };
}

export function canEditSelection(detail) {
  return Boolean(detail?.capabilities?.canEdit);
}
