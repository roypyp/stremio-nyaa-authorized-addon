export function splitCsv(value) {
  return String(value ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}


export function parseBoolean(value, fallback = false) {
  if (value == null || String(value).trim() === "") return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

export function clampInt(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function asArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

export function pad2(value) {
  return String(value).padStart(2, "0");
}

export function normalizeTitle(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[._]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseInfoHash(value) {
  const text = String(value ?? "").trim();
  const direct = text.match(/^[a-fA-F0-9]{40}$/)?.[0];
  if (direct) return direct.toLowerCase();

  const magnet = text.match(/[?&]xt=urn:btih:([a-zA-Z0-9]{32,40})/i)?.[1];
  if (!magnet) return null;

  // Stremio accepts the hexadecimal hash exposed by Nyaa RSS. Base32-only
  // magnet hashes are deliberately ignored rather than converted incorrectly.
  return /^[a-fA-F0-9]{40}$/.test(magnet) ? magnet.toLowerCase() : null;
}

export function parseVideoId(type, id) {
  if (type === "movie") {
    const match = String(id).match(/^(tt\d+)$/);
    return match ? { imdbId: match[1], season: null, episode: null } : null;
  }

  if (type === "series") {
    const match = String(id).match(/^(tt\d+):(\d+):(\d+)$/);
    if (!match) return null;
    return {
      imdbId: match[1],
      season: Number.parseInt(match[2], 10),
      episode: Number.parseInt(match[3], 10)
    };
  }

  return null;
}

export function inferQuality(title) {
  const match = String(title).match(/\b(2160p|1080p|720p|480p)\b/i);
  return match ? match[1].toLowerCase() : "unknown";
}
