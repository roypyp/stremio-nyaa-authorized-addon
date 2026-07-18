import { XMLParser } from "fast-xml-parser";
import {
  asArray,
  inferQuality,
  normalizeTitle,
  parseInfoHash,
  pad2
} from "./utils.js";

const NYAA_BASE = "https://nyaa.si/";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: false,
  parseTagValue: false,
  trimValues: true
});

function scalar(value) {
  if (value == null) return "";
  if (typeof value === "object") return String(value["#text"] ?? "");
  return String(value);
}

function namespaced(item, localName) {
  const exact = item[`nyaa:${localName}`];
  if (exact != null) return scalar(exact);

  const key = Object.keys(item).find((candidate) => candidate.endsWith(`:${localName}`));
  return key ? scalar(item[key]) : "";
}

function parseItem(item, uploader, query) {
  const title = normalizeTitle(scalar(item.title));
  const rawLink = scalar(item.link);
  const rawGuid = scalar(item.guid);
  const infoHash = parseInfoHash(namespaced(item, "infoHash"))
    ?? parseInfoHash(rawLink)
    ?? parseInfoHash(rawGuid);

  if (!title || !infoHash) return null;

  const seeders = Number.parseInt(namespaced(item, "seeders"), 10) || 0;
  const leechers = Number.parseInt(namespaced(item, "leechers"), 10) || 0;
  const downloads = Number.parseInt(namespaced(item, "downloads"), 10) || 0;
  const size = namespaced(item, "size") || "unknown size";
  const trusted = namespaced(item, "trusted").toLowerCase() === "yes";
  const remake = namespaced(item, "remake").toLowerCase() === "yes";
  const quality = inferQuality(title);

  return {
    title,
    infoHash,
    uploader,
    query,
    seeders,
    leechers,
    downloads,
    size,
    trusted,
    remake,
    quality
  };
}

export function buildQueries({ type, titles, season, episode }) {
  const uniqueTitles = [...new Set(
    titles.map(normalizeTitle).filter(Boolean)
  )];

  if (type === "movie") return uniqueTitles;

  const s = pad2(season);
  const e = pad2(episode);
  const queries = [];

  for (const title of uniqueTitles) {
    queries.push(`${title} S${s}E${e}`);
    queries.push(`${title} ${e}`);
    if (String(episode) !== e) queries.push(`${title} ${episode}`);
  }

  return [...new Set(queries)];
}

async function fetchRss({ uploader, query, category, filter, timeoutMs }) {
  const url = new URL(NYAA_BASE);
  url.searchParams.set("page", "rss");
  url.searchParams.set("u", uploader);
  url.searchParams.set("q", query);
  url.searchParams.set("c", category);
  url.searchParams.set("f", filter);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      headers: {
        "accept": "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8",
        "user-agent": "stremio-nyaa-authorized-addon/1.1"
      },
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`Nyaa returned HTTP ${response.status}`);
    }

    const xml = await response.text();
    const parsed = parser.parse(xml);
    return asArray(parsed?.rss?.channel?.item)
      .map((item) => parseItem(item, uploader, query))
      .filter(Boolean);
  } finally {
    clearTimeout(timer);
  }
}

function searchable(value) {
  return normalizeTitle(value)
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function containsRequiredPhrase(title, requiredTitlePhrases) {
  if (requiredTitlePhrases.length === 0) return true;
  const normalized = searchable(title);
  return requiredTitlePhrases.some((phrase) => normalized.includes(searchable(phrase)));
}

export function englishSubtitleConfidence(title, markers = []) {
  const raw = String(title ?? "");
  const normalized = searchable(raw);

  if (/\b(raw|unsubbed|no[ ._-]?subs?|japanese[ ._-]?only)\b/i.test(raw)) return -1;
  if (/\[(eng|english)\]/i.test(raw)) return 3;

  let confidence = 0;
  for (const marker of markers) {
    const cleanMarker = searchable(marker);
    if (cleanMarker && normalized.includes(cleanMarker)) {
      confidence = Math.max(confidence, /multi|dual/.test(cleanMarker) ? 2 : 3);
    }
  }

  if (/\beng(?:lish)?[ ._-]*sub(?:s|titles?)?\b/i.test(raw)) confidence = Math.max(confidence, 3);
  if (/\b(?:multi|multiple)[ ._-]*sub(?:s|titles?)?\b/i.test(raw)) confidence = Math.max(confidence, 2);
  if (/\bdual[ ._-]*audio\b/i.test(raw)) confidence = Math.max(confidence, 1);

  return confidence;
}

function isBatch(title) {
  return /\b(batch|complete|全集|全話|season[ ._-]*pack|episodes?\s*\d+\s*[-~]\s*\d+)\b/i.test(title);
}

function episodeMatchScore(title, season, episode) {
  const escapedEpisode = String(episode).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const paddedEpisode = pad2(episode);
  const paddedSeason = pad2(season);
  const patterns = [
    { regex: new RegExp(`\\bS0?${season}E0?${episode}\\b`, "i"), score: 180 },
    { regex: new RegExp(`\\bS${paddedSeason}E${paddedEpisode}\\b`, "i"), score: 180 },
    { regex: new RegExp(`\\b(?:EP?|Episode)[ ._-]*0?${escapedEpisode}\\b`, "i"), score: 140 },
    { regex: new RegExp(`(?:^|[ ._\\-\\[])${paddedEpisode}(?:v\\d+)?(?:$|[ ._\\-\\]])`, "i"), score: 110 },
    { regex: new RegExp(`(?:^|[ ._\\-\\[])0?${escapedEpisode}(?:v\\d+)?(?:$|[ ._\\-\\]])`, "i"), score: 90 }
  ];

  return patterns.find(({ regex }) => regex.test(title))?.score ?? 0;
}

function qualityScore(quality) {
  return {
    "2160p": 420,
    "1080p": 380,
    "720p": 220,
    "480p": 80,
    "unknown": 20
  }[quality] ?? 0;
}

function codecScore(title) {
  if (/\b(?:hevc|h[ ._-]?265|x265)\b/i.test(title)) return 35;
  if (/\b(?:avc|h[ ._-]?264|x264)\b/i.test(title)) return 25;
  if (/\bav1\b/i.test(title)) return 15;
  return 0;
}

function audioLabel(title) {
  if (/\bdual[ ._-]*audio\b/i.test(title)) return "dual audio";
  if (/\b(?:jpn|japanese)[ ._-]*(?:audio)?\b/i.test(title)) return "Japanese audio";
  return "audio unspecified";
}

export function scoreRelease(item, { type, season, episode, englishSubMarkers }) {
  const subtitleConfidence = englishSubtitleConfidence(item.title, englishSubMarkers);
  const episodeScore = type === "series" ? episodeMatchScore(item.title, season, episode) : 120;

  let score = qualityScore(item.quality);
  score += subtitleConfidence * 180;
  score += episodeScore;
  score += item.trusted ? 100 : 0;
  score += item.remake ? -90 : 60;
  score += codecScore(item.title);
  score += Math.min(140, Math.log2(item.seeders + 1) * 24);
  score += Math.min(40, Math.log10(item.downloads + 1) * 10);
  if (/\b(?:jpn|japanese)[ ._-]*(?:audio)?\b/i.test(item.title)) score += 30;
  if (isBatch(item.title)) score -= 350;

  return {
    ...item,
    score,
    subtitleConfidence,
    subtitleLabel: subtitleConfidence >= 3
      ? "English subtitles"
      : subtitleConfidence === 2
        ? "multi-subs (English marker required)"
        : subtitleConfidence === 1
          ? "dual audio (subtitle track not guaranteed)"
          : "English subtitles not identified",
    audioLabel: audioLabel(item.title),
    batch: isBatch(item.title),
    episodeMatchScore: episodeScore
  };
}

export async function searchAuthorizedNyaa({
  type,
  titles,
  season,
  episode,
  uploaders,
  category,
  filter,
  timeoutMs,
  minSeeders,
  maxResults,
  requiredTitlePhrases,
  englishSubMarkers,
  requireEnglishSubs,
  allowBatches
}) {
  if (uploaders.length === 0) return [];

  const queries = buildQueries({ type, titles, season, episode });
  const tasks = uploaders.flatMap((uploader) =>
    queries.map((query) => fetchRss({ uploader, query, category, filter, timeoutMs }))
  );

  const settled = await Promise.allSettled(tasks);
  const results = settled
    .filter((result) => result.status === "fulfilled")
    .flatMap((result) => result.value)
    .filter((item) => item.seeders >= minSeeders)
    .filter((item) => containsRequiredPhrase(item.title, requiredTitlePhrases))
    .map((item) => scoreRelease(item, { type, season, episode, englishSubMarkers }))
    .filter((item) => !requireEnglishSubs || item.subtitleConfidence >= 2)
    .filter((item) => allowBatches || !item.batch);

  const deduped = new Map();
  for (const item of results) {
    const previous = deduped.get(item.infoHash);
    if (!previous || item.score > previous.score) {
      deduped.set(item.infoHash, item);
    }
  }

  return [...deduped.values()]
    .sort((a, b) => b.score - a.score || b.seeders - a.seeders || b.downloads - a.downloads)
    .slice(0, maxResults);
}
