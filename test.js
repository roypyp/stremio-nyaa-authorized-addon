import test from "node:test";
import assert from "node:assert/strict";
import { collectTitleVariants } from "./src/metadata.js";
import { buildQueries, englishSubtitleConfidence, scoreRelease } from "./src/nyaa.js";
import { parseBoolean, parseInfoHash, parseVideoId, splitCsv } from "./src/utils.js";

test("parses Stremio movie and episode IDs", () => {
  assert.deepEqual(parseVideoId("movie", "tt1254207"), {
    imdbId: "tt1254207",
    season: null,
    episode: null
  });
  assert.deepEqual(parseVideoId("series", "tt1234567:2:9"), {
    imdbId: "tt1234567",
    season: 2,
    episode: 9
  });
  assert.equal(parseVideoId("series", "bad"), null);
});

test("extracts hexadecimal BTIH hashes", () => {
  const hash = "0123456789abcdef0123456789abcdef01234567";
  assert.equal(parseInfoHash(hash.toUpperCase()), hash);
  assert.equal(parseInfoHash(`magnet:?xt=urn:btih:${hash}&dn=test`), hash);
  assert.equal(parseInfoHash("not-a-hash"), null);
});

test("parses configuration values", () => {
  assert.deepEqual(splitCsv(" alpha, beta ,,gamma "), ["alpha", "beta", "gamma"]);
  assert.equal(parseBoolean("yes", false), true);
  assert.equal(parseBoolean("off", true), false);
  assert.equal(parseBoolean("unknown", true), true);
});

test("collects English, romaji, native, and synonym titles without duplicates", () => {
  assert.deepEqual(collectTitleVariants(
    { name: "Frieren: Beyond Journey's End" },
    {
      title: {
        english: "Frieren: Beyond Journey's End",
        romaji: "Sousou no Frieren",
        native: "葬送のフリーレン"
      },
      synonyms: ["Frieren at the Funeral", "Sousou no Frieren"]
    },
    6
  ), [
    "Frieren: Beyond Journey's End",
    "Sousou no Frieren",
    "葬送のフリーレン",
    "Frieren at the Funeral"
  ]);
});

test("builds episode searches for every title variant", () => {
  const queries = buildQueries({
    type: "series",
    titles: ["English Name", "日本語名"],
    season: 2,
    episode: 9
  });
  assert.ok(queries.includes("English Name S02E09"));
  assert.ok(queries.includes("English Name 09"));
  assert.ok(queries.includes("日本語名 S02E09"));
});

test("identifies English-subtitle markers and rejects raw releases", () => {
  const markers = ["english subs", "multi subs"];
  assert.equal(englishSubtitleConfidence("Show 01 [English Subs]", markers), 3);
  assert.equal(englishSubtitleConfidence("Show 01 [Multi Subs]", markers), 2);
  assert.equal(englishSubtitleConfidence("Show 01 RAW", markers), -1);
});

test("ranks a strong English-subbed episode above a raw release", () => {
  const base = {
    infoHash: "0123456789abcdef0123456789abcdef01234567",
    uploader: "AuthorizedUploader",
    query: "Show 01",
    leechers: 0,
    downloads: 100,
    size: "1 GiB",
    trusted: true,
    remake: false
  };

  const subbed = scoreRelease({
    ...base,
    title: "Show - 01 [1080p] [English Subs] [JPN Audio]",
    quality: "1080p",
    seeders: 25
  }, {
    type: "series",
    season: 1,
    episode: 1,
    englishSubMarkers: ["english subs"]
  });

  const raw = scoreRelease({
    ...base,
    title: "Show - 01 [2160p] RAW",
    quality: "2160p",
    seeders: 100
  }, {
    type: "series",
    season: 1,
    episode: 1,
    englishSubMarkers: ["english subs"]
  });

  assert.ok(subbed.score > raw.score);
  assert.equal(subbed.subtitleLabel, "English subtitles");
});
