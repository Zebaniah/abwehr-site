function normalizeText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function hasBracketedCallsign(callsign) {
  return /\[[^\]\s][^\]]*\]/.test(String(callsign || ""));
}

export function extractTrackedTags(callsign, trackedTagSet = new Set()) {
  const tags = [];
  for (const match of String(callsign || "").toUpperCase().matchAll(/\[([A-Z0-9-]{1,16})\]/g)) {
    const tag = String(match[1] || "").trim().toUpperCase();
    if (tag && trackedTagSet.has(tag)) tags.push(tag);
  }
  return Array.from(new Set(tags));
}

function includesAny(text, variants) {
  return variants.some((variant) => text.includes(variant));
}

export function isMrpApplicableAircraft(aircraft) {
  const text = normalizeText(aircraft);
  if (!text) return false;

  if (
    includesAny(text, [
      "mirage 2000 5",
      "f 14b tomcat",
      "f 15c eagle",
      "f 22 raptor",
      "alphajet paf",
      "su 35",
      "sukhoi su 35",
      "dassault rafale",
      "f 16 fighting falcon",
      "f a 18f super hornet",
      "f 35b lightning ii",
      "chengdu j 20",
      "northrop yf 23",
      "mirage f1",
      "t 38 talon",
      "northrop t 38 talon",
      "mq9b reaper",
      "bell uh 1h iroquois",
      "sikorsky s 97 raider",
      "uh 60 black hawk",
      "eurocopter ec135",
      "ec135",
      "xb 70 valkyrie",
      "north american xb 70 valkyrie",
      "b 2 spirit",
      "northrop grumman b 2 spirit",
      "concorde",
      "a 10c thunderbolt ii",
      "an 225",
      "bae 146",
      "atr 72 600",
      "dash 8 q400",
      "dc 3",
      "aw609",
      "p 8i poseidon",
      "dornier do 228",
      "hughes osage",
      "r22",
      "r44",
      "jf2 5",
      "jf2-5",
      "bombardier challenger 650",
      "bombardier crj900",
      "a400m",
      "ilyushin il 96 300",
      "tupolev 204 100",
      "airbus a320 100",
      "airbus a350 1000",
      "embraer 190",
      "boeing kc 135r stratotanker",
      "boeing 737 900",
      "boeing 777 200",
      "boeing 777 200er",
      "boeing 777 200lr",
      "boeing 777 9x",
    ])
  ) {
    return true;
  }

  if (text.includes("piper")) return true;
  if (text.includes("dhc")) return true;
  if (text.includes("cessna")) return true;
  if (text.includes("boeing")) return true;
  if (text.includes("crj")) return true;
  if (text.includes("embraer")) return true;
  if (text.includes("airbus")) return true;

  return false;
}

export function getMrpPlayerStatus(player, trackedTagSet = new Set()) {
  const trackedTags = extractTrackedTags(player?.callsign, trackedTagSet);
  const hasValidCallsign = hasBracketedCallsign(player?.callsign);
  const hasTrackedTag = trackedTags.length > 0;
  const applicableAircraft = isMrpApplicableAircraft(player?.aircraft);
  const isCompliant = hasValidCallsign && hasTrackedTag && applicableAircraft;
  return {
    hasValidCallsign,
    trackedTags,
    hasTrackedTag,
    applicableAircraft,
    isCompliant,
    markerColor: isCompliant ? "#38b26c" : "#d65252",
    pillLabel: isCompliant ? "mrp" : "out",
  };
}
