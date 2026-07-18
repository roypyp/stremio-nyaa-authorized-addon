import "dotenv/config";
import http from "node:http";
import { getAnimeTitleVariants, getCinemetaMetadata } from "./metadata.js";
import { searchAuthorizedNyaa } from "./nyaa.js";
import { clampInt, parseBoolean, parseVideoId, splitCsv } from "./utils.js";

const DEFAULT_ENGLISH_SUB_MARKERS = [
  "eng sub",
  "eng subs",
  "english sub",
  "english subs",
  "english subtitles",
  "multi sub",
  "multi subs",
  "multi-sub",
  "multisub",
  "dual audio"
];

const config = {
  port: clampInt(process.env.PORT, 7000, 1, 65535),
  uploaders: splitCsv(process.env.ALLOWED_UPLOADERS),
  category: process.env.NYAA_CATEGORY || "1_0",
  filter: process.env.NYAA_FILTER || "0",
  maxResults: clampInt(process.env.MAX_RESULTS, 12, 1, 50),
  maxTitleVariants: clampInt(process.env.MAX_TITLE_VARIANTS, 6, 1, 12),
  minSeeders: clampInt(process.env.MIN_SEEDERS, 1, 0, 1000000),
  timeoutMs: clampInt(process.env.REQUEST_TIMEOUT_MS, 8000, 1000, 30000),
  cacheTtlMs: clampInt(process.env.CACHE_TTL_SECONDS, 300, 0, 86400) * 1000,
  requiredTitlePhrases: splitCsv(process.env.REQUIRED_TITLE_PHRASES),
  englishSubMarkers: splitCsv(process.env.ENGLISH_SUB_MARKERS).length
    ? splitCsv(process.env.ENGLISH_SUB_MARKERS)
    : DEFAULT_ENGLISH_SUB_MARKERS,
  requireEnglishSubs: parseBoolean(process.env.REQUIRE_ENGLISH_SUBS, true),
  allowBatches: parseBoolean(process.env.ALLOW_BATCHES, false)
};

export const manifest = {
  id: "org.example.nyaa.authorized.anime",
  version: "1.1.0",
  name: "Authorized Anime Sources",
  description: "Searches authorized Nyaa uploaders using English, romaji, and Japanese anime titles, then ranks English-subtitled releases.",
  resources: ["stream"],
  types: ["movie", "series"],
  idPrefixes: ["tt"],
  catalogs: [],
  behaviorHints: {
    configurable: false,
    configurationRequired: false
  }
};

const cache = new Map();

function cacheGet(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function cacheSet(key, value) {
  if (config.cacheTtlMs <= 0) return;
  cache.set(key, { value, expiresAt: Date.now() + config.cacheTtlMs });
  if (cache.size > 500) {
    const firstKey = cache.keys().next().value;
    cache.delete(firstKey);
  }
}

export async function getStreams(type, id) {
  const parsedId = parseVideoId(type, id);
  if (!parsedId || !["movie", "series"].includes(type)) {
    return { streams: [] };
  }

  // Safe by default: without an explicit uploader allowlist, the add-on does
  // not query Nyaa or return any torrent source.
  if (config.uploaders.length === 0) {
    console.warn("ALLOWED_UPLOADERS is empty; returning no streams.");
    return { streams: [] };
  }

  const cacheKey = `${type}:${id}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  try {
    const meta = await getCinemetaMetadata({
      type,
      imdbId: parsedId.imdbId,
      timeoutMs: config.timeoutMs
    });

    const titles = await getAnimeTitleVariants({
      meta,
      timeoutMs: config.timeoutMs,
      maxTitles: config.maxTitleVariants
    });

    const matches = await searchAuthorizedNyaa({
      type,
      titles,
      season: parsedId.season,
      episode: parsedId.episode,
      uploaders: config.uploaders,
      category: config.category,
      filter: config.filter,
      timeoutMs: config.timeoutMs,
      minSeeders: config.minSeeders,
      maxResults: config.maxResults,
      requiredTitlePhrases: config.requiredTitlePhrases,
      englishSubMarkers: config.englishSubMarkers,
      requireEnglishSubs: config.requireEnglishSubs,
      allowBatches: config.allowBatches
    });

    const response = {
      streams: matches.map((item, index) => ({
        infoHash: item.infoHash,
        name: `Authorized Anime • ${item.quality} • EN Subs${index === 0 ? " • Best" : ""}`,
        description: [
          item.title,
          `${item.size} • ${item.seeders} seeders • uploader: ${item.uploader}`,
          `${item.subtitleLabel} • ${item.audioLabel}`,
          item.trusted ? "Trusted uploader marker" : null,
          item.remake ? "Marked as remake" : null,
          `Matched through: ${item.query}`
        ].filter(Boolean).join("\n"),
        behaviorHints: {
          bingeGroup: `authorized-anime-${item.uploader}-${item.quality}-engsub`
        }
      }))
    };

    cacheSet(cacheKey, response);
    return response;
  } catch (error) {
    console.error(`Stream lookup failed for ${type}/${id}:`, error.message);
    return { streams: [] };
  }
}

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "*",
    "content-type": "application/json; charset=utf-8",
    "cache-control": statusCode === 200 ? "public, max-age=60" : "no-store"
  });
  response.end(JSON.stringify(body));
}

export function createServer() {
  return http.createServer(async (request, response) => {
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "GET, OPTIONS"
      });
      response.end();
      return;
    }

    if (request.method !== "GET") {
      sendJson(response, 405, { error: "Method not allowed" });
      return;
    }

    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);

    if (url.pathname === "/manifest.json") {
      sendJson(response, 200, manifest);
      return;
    }

    if (url.pathname === "/") {
      sendJson(response, 200, {
        name: manifest.name,
        manifest: "/manifest.json",
        safety: "Only explicitly allowlisted, authorized uploaders are searched."
      });
      return;
    }

    const streamMatch = url.pathname.match(/^\/stream\/(movie|series)\/([^/]+)\.json$/);
    if (streamMatch) {
      const [, type, encodedId] = streamMatch;
      let id;
      try {
        id = decodeURIComponent(encodedId);
      } catch {
        sendJson(response, 400, { streams: [] });
        return;
      }
      sendJson(response, 200, await getStreams(type, id));
      return;
    }

    sendJson(response, 404, { error: "Not found" });
  });
}

const isMainModule = process.argv[1] && new URL(import.meta.url).pathname === process.argv[1];
if (isMainModule) {
  createServer().listen(config.port, "0.0.0.0", () => {
    console.log(`Authorized Anime Sources manifest: http://127.0.0.1:${config.port}/manifest.json`);
    console.log(`Allowed uploaders: ${config.uploaders.length ? config.uploaders.join(", ") : "none (safe mode)"}`);
  });
}
