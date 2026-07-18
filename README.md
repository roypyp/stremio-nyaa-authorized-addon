# Authorized Anime Sources — Stremio add-on

A Node.js Stremio stream add-on that searches Nyaa RSS **only for explicitly allowlisted uploader accounts**. It is intended for releases you created, public-domain or Creative Commons anime, and other content you have permission to access.

The add-on is safe by default: when `ALLOWED_UPLOADERS` is empty, it returns no streams.

## What version 1.1 adds

- Looks up the selected Stremio movie or episode through Cinemeta.
- Uses AniList title search to obtain English, romaji, native Japanese, and synonym titles.
- Searches each title variant with anime-style episode patterns.
- Requires recognizable English-subtitle markers by default.
- Ranks results using episode match, subtitle confidence, resolution, trusted/remake flags, codec, seeders, and downloads.
- Avoids batch/season packs by default because an info hash alone cannot reliably select the correct episode file.

Subtitle detection is a release-title heuristic. Configure `ENGLISH_SUB_MARKERS` to match the naming convention used by your authorized uploader.

## Requirements

- Node.js 20 or newer
- A Stremio client
- One or more Nyaa uploader names you own, administer, or are authorized to use

## Setup

```bash
npm install
cp .env.example .env
```

Edit `.env` and set:

```dotenv
ALLOWED_UPLOADERS=YourUploaderName,AnotherAuthorizedUploader
```

Start the server:

```bash
npm start
```

Install this add-on URL in Stremio:

```text
http://127.0.0.1:7000/manifest.json
```

A `Dockerfile` is included for deployment. On a public host, install the HTTPS URL ending in `/manifest.json`.

## Configuration

- `ALLOWED_UPLOADERS`: required uploader allowlist; empty means no results.
- `REQUIRE_ENGLISH_SUBS`: defaults to `true`.
- `ENGLISH_SUB_MARKERS`: release-title phrases that indicate English subtitles.
- `ALLOW_BATCHES`: defaults to `false` to reduce wrong-episode selection.
- `MAX_TITLE_VARIANTS`: defaults to `6`.
- `NYAA_CATEGORY`: defaults to `1_0`.
- `NYAA_FILTER`: defaults to `0`.
- `MAX_RESULTS`: defaults to `12`.
- `MIN_SEEDERS`: defaults to `1`.
- `REQUIRED_TITLE_PHRASES`: optional extra title allowlist.
- `REQUEST_TIMEOUT_MS`: upstream request timeout.
- `CACHE_TTL_SECONDS`: in-memory cache duration.

## Notes

- Stremio maps series requests as `{imdb id}:{season}:{episode}` and torrent streams may be returned with an `infoHash`.
- The code does not download torrent files, proxy video, use debrid services, bypass access controls, or hide peer-to-peer activity.
- A torrent info hash can expose the user's IP address to peers. Users are responsible for local law, licenses, and permissions.
- AniList or Nyaa formats and behavior can change; failed AniList enrichment falls back to the Cinemeta title.

## Development checks

```bash
npm run check
npm test
```
