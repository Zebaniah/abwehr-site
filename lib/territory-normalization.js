const BUILTIN_COUNTRY_ALIASES = {
  "Bahamas": "The Bahamas",
  "Brunei Darussalam": "Brunei",
  "Central African Rep": "Central African Republic",
  "Congo, Dem Rep of the": "Democratic Republic of the Congo",
  "Congo, Rep of the": "Republic of the Congo",
  "Falkland Islands (UK)": "Falkland Islands",
  "Gambia, The": "Gambia",
  "Sao Tome & Principe": "Sao Tome and Principe",
  "São Tomé and Principe": "Sao Tome and Principe",
  "Serbia": "Republic of Serbia",
  "Tanzania": "United Republic of Tanzania",
  "Timor-Leste": "East Timor",
  "Trinidad & Tobago": "Trinidad and Tobago",
  "United States": "United States of America",
};

function stripDiacritics(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function normalizeCountryLookup(value) {
  return stripDiacritics(value)
    .replace(/&/g, " and ")
    .replace(/_/g, " ")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function formatCountryLabel(value) {
  return String(value || "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
}

export function getFeatureCountryCandidates(properties = {}) {
  const values = [
    properties.name,
    properties.NAME,
    properties.ADMIN,
    properties.admin,
    properties.COUNTRY,
    properties.country,
    properties.SOVEREIGNT,
    properties.sovereignt,
    properties.BRK_NAME,
    properties.brk_name,
    properties.FORMAL_EN,
    properties.formal_en,
  ];
  return Array.from(new Set(values.map(formatCountryLabel).filter(Boolean)));
}

export function createCountryAliasMap(overrides = {}) {
  const aliases = new Map();

  function registerAlias(alias, canonical) {
    const aliasLabel = formatCountryLabel(alias);
    const canonicalLabel = formatCountryLabel(canonical);
    if (!aliasLabel || !canonicalLabel) return;
    aliases.set(normalizeCountryLookup(aliasLabel), canonicalLabel);
  }

  for (const [alias, canonical] of Object.entries(BUILTIN_COUNTRY_ALIASES)) {
    registerAlias(alias, canonical);
    registerAlias(canonical, canonical);
  }

  for (const [left, right] of Object.entries(overrides || {})) {
    const canonical = BUILTIN_COUNTRY_ALIASES[left] || BUILTIN_COUNTRY_ALIASES[right] || right || left;
    registerAlias(left, canonical);
    registerAlias(right, canonical);
    registerAlias(canonical, canonical);
  }

  return aliases;
}

export function canonicalizeCountryName(value, aliasMapOrOverrides = {}) {
  const label = formatCountryLabel(value);
  if (!label) return "";
  const aliasMap = aliasMapOrOverrides instanceof Map
    ? aliasMapOrOverrides
    : createCountryAliasMap(aliasMapOrOverrides);
  return aliasMap.get(normalizeCountryLookup(label)) || label;
}

export function buildTerritoryLookup(rows = [], overrides = {}) {
  const aliasMap = createCountryAliasMap(overrides);
  const lookup = new Map();

  for (const territory of rows || []) {
    const canonicalCountry = canonicalizeCountryName(territory?.canonicalCountry || territory?.country, aliasMap);
    if (!canonicalCountry) continue;
    lookup.set(normalizeCountryLookup(canonicalCountry), territory);
    lookup.set(normalizeCountryLookup(territory?.country), territory);
  }

  for (const [alias, canonical] of Object.entries(BUILTIN_COUNTRY_ALIASES)) {
    const territory = lookup.get(normalizeCountryLookup(canonical));
    if (territory) lookup.set(normalizeCountryLookup(alias), territory);
  }

  for (const [left, right] of Object.entries(overrides || {})) {
    const leftMatch = lookup.get(normalizeCountryLookup(left));
    const rightMatch = lookup.get(normalizeCountryLookup(right));
    const territory = rightMatch || leftMatch;
    if (!territory) continue;
    lookup.set(normalizeCountryLookup(left), territory);
    lookup.set(normalizeCountryLookup(right), territory);
  }

  return { aliasMap, lookup };
}

export function resolveTerritoryFromFeature(properties, lookupState) {
  const lookup = lookupState?.lookup || new Map();
  for (const candidate of getFeatureCountryCandidates(properties)) {
    const territory = lookup.get(normalizeCountryLookup(candidate));
    if (territory) {
      return {
        territory,
        matchedName: candidate,
      };
    }
  }
  return null;
}
