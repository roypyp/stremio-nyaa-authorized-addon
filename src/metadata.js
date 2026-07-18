const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
const ANILIST_ENDPOINT = "https://graphql.anilist.co";

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function getCinemetaMetadata({ type, imdbId, timeoutMs }) {
  const url = `${CINEMETA_BASE}/meta/${encodeURIComponent(type)}/${encodeURIComponent(imdbId)}.json`;
  const response = await fetchWithTimeout(url, {
    headers: { "user-agent": "stremio-nyaa-authorized-addon/1.1" }
  }, timeoutMs);

  if (!response.ok) {
    throw new Error(`Cinemeta returned HTTP ${response.status}`);
  }

  const body = await response.json();
  if (!body?.meta?.name) {
    throw new Error(`No Cinemeta metadata found for ${type}/${imdbId}`);
  }

  return body.meta;
}

function normalizeForComparison(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractYear(meta) {
  const candidates = [meta?.releaseInfo, meta?.released, meta?.year];
  for (const candidate of candidates) {
    const match = String(candidate ?? "").match(/\b(19|20)\d{2}\b/);
    if (match) return Number.parseInt(match[0], 10);
  }
  return null;
}

function mediaTitles(media) {
  return [
    media?.title?.english,
    media?.title?.romaji,
    media?.title?.native,
    ...(Array.isArray(media?.synonyms) ? media.synonyms : [])
  ].filter(Boolean);
}

function scoreAnimeCandidate(media, requestedTitle, requestedYear) {
  const requested = normalizeForComparison(requestedTitle);
  const titles = mediaTitles(media).map(normalizeForComparison).filter(Boolean);

  let score = 0;
  for (const title of titles) {
    if (title === requested) score = Math.max(score, 1000);
    else if (title.startsWith(requested) || requested.startsWith(title)) score = Math.max(score, 700);
    else if (title.includes(requested) || requested.includes(title)) score = Math.max(score, 450);
  }

  if (requestedYear && media?.seasonYear) {
    const difference = Math.abs(requestedYear - media.seasonYear);
    score += difference === 0 ? 120 : difference === 1 ? 40 : -difference * 10;
  }

  if (["TV", "TV_SHORT", "MOVIE", "ONA", "OVA", "SPECIAL"].includes(media?.format)) {
    score += 20;
  }

  return score;
}

export function collectTitleVariants(meta, animeMedia, maxTitles = 6) {
  const ordered = [
    meta?.name,
    animeMedia?.title?.english,
    animeMedia?.title?.romaji,
    animeMedia?.title?.native,
    ...(Array.isArray(animeMedia?.synonyms) ? animeMedia.synonyms : [])
  ];

  const seen = new Set();
  const titles = [];
  for (const value of ordered) {
    const title = String(value ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
    const key = normalizeForComparison(title);
    if (!title || !key || seen.has(key)) continue;
    seen.add(key);
    titles.push(title);
    if (titles.length >= maxTitles) break;
  }

  return titles;
}

export async function getAnimeTitleVariants({ meta, timeoutMs, maxTitles = 6 }) {
  const fallback = collectTitleVariants(meta, null, maxTitles);
  if (!meta?.name) return fallback;

  const query = `
    query AnimeTitleSearch($search: String!) {
      Page(page: 1, perPage: 6) {
        media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
          id
          format
          seasonYear
          title { english romaji native }
          synonyms
        }
      }
    }
  `;

  try {
    const response = await fetchWithTimeout(ANILIST_ENDPOINT, {
      method: "POST",
      headers: {
        "accept": "application/json",
        "content-type": "application/json",
        "user-agent": "stremio-nyaa-authorized-addon/1.1"
      },
      body: JSON.stringify({ query, variables: { search: meta.name } })
    }, timeoutMs);

    if (!response.ok) {
      throw new Error(`AniList returned HTTP ${response.status}`);
    }

    const body = await response.json();
    if (body?.errors?.length) {
      throw new Error(body.errors.map((error) => error.message).join("; "));
    }

    const candidates = Array.isArray(body?.data?.Page?.media) ? body.data.Page.media : [];
    const requestedYear = extractYear(meta);
    const best = candidates
      .map((media) => ({ media, score: scoreAnimeCandidate(media, meta.name, requestedYear) }))
      .sort((a, b) => b.score - a.score)[0]?.media;

    return collectTitleVariants(meta, best, maxTitles);
  } catch (error) {
    console.warn(`AniList title lookup failed for ${meta.name}: ${error.message}`);
    return fallback;
  }
}
