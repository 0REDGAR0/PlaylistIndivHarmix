import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { homedir } from "node:os";

const OUTPUT_DIR = join(process.cwd(), "output");
const VERIFIED_CSV = join(OUTPUT_DIR, "spotify_tidal_mapping_verified.csv");
const SUGGESTIONS_CSV = join(OUTPUT_DIR, "spotify_tidal_mapping_suggestions.csv");
const UNMATCHED_CSV = join(OUTPUT_DIR, "spotify_tidal_mapping_unmatched.csv");

const VERIFIED_HEADERS = [
  "spotifyTrackId",
  "isrc",
  "title",
  "artist",
  "album",
  "tidalId",
  "tidalTitle",
  "tidalArtist",
  "tidalAlbum",
  "tidalIsrc",
  "validationSource",
];

const SUGGESTION_HEADERS = [
  ...VERIFIED_HEADERS,
  "suggestionReason",
];

const UNMATCHED_HEADERS = [
  "spotifyTrackId",
  "isrc",
  "title",
  "artist",
  "album",
  "reason",
];

function parseArgs(argv) {
  const args = {
    spotifyCsv: undefined,
    tidalCatalog: join(OUTPUT_DIR, "serato_tidal_catalog.csv"),
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--spotify-csv") args.spotifyCsv = argv[++i];
    else if (arg === "--tidal-catalog") args.tidalCatalog = argv[++i];
  }

  if (!args.spotifyCsv) {
    args.spotifyCsv = join(homedir(), "Downloads", "playlistindivharmix_spotify_isrc_export.csv");
  }

  return args;
}

function csvEscape(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, "\"\"")}"` : text;
}

function writeCsv(path, headers, rows) {
  const text = [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => csvEscape(row[header])).join(",")),
  ].join("\r\n");
  return writeFile(path, `${text}\r\n`, "utf8");
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];

    if (char === "\"") {
      if (inQuotes && next === "\"") {
        current += "\"";
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === "," && !inQuotes) {
      row.push(current);
      current = "";
      continue;
    }

    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") index += 1;
      row.push(current);
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      current = "";
      continue;
    }

    current += char;
  }

  row.push(current);
  if (row.some((cell) => cell.length > 0)) rows.push(row);

  if (rows.length === 0) return [];
  const headers = rows[0].map((header) => header.trim());
  return rows.slice(1).map((cells) => {
    const record = {};
    headers.forEach((header, index) => {
      record[header] = (cells[index] ?? "").trim();
    });
    return record;
  });
}

async function readCsv(path) {
  return parseCsv(await readFile(path, "utf8"));
}

function normalizeIsrc(value) {
  return String(value ?? "").trim().toUpperCase();
}

function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(feat|featuring|ft)\.?\b.*$/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenSet(value) {
  return new Set(normalizeText(value).split(/\s+/).filter((token) => token.length > 1));
}

function tokenOverlapScore(left, right) {
  const leftTokens = tokenSet(left);
  const rightTokens = tokenSet(right);
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;
  let matches = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) matches += 1;
  }
  return matches / Math.max(leftTokens.size, rightTokens.size);
}

function isCloseSuggestion(spotifyRow, tidalRow) {
  const titleScore = tokenOverlapScore(spotifyRow.title, tidalRow.tidalTitle);
  const artistScore = tokenOverlapScore(spotifyRow.artist, tidalRow.tidalArtist);
  const albumScore = tokenOverlapScore(spotifyRow.album, tidalRow.tidalAlbum);
  const albumMissing = !normalizeText(spotifyRow.album) || !normalizeText(tidalRow.tidalAlbum);
  return titleScore >= 0.8 && artistScore >= 0.5 && (albumMissing || albumScore >= 0.5);
}

function makeMappingRow(spotifyRow, tidalRow, validationSource) {
  return {
    spotifyTrackId: spotifyRow.spotifyTrackId,
    isrc: normalizeIsrc(spotifyRow.isrc),
    title: spotifyRow.title,
    artist: spotifyRow.artist,
    album: spotifyRow.album,
    tidalId: tidalRow.tidalId,
    tidalTitle: tidalRow.tidalTitle,
    tidalArtist: tidalRow.tidalArtist,
    tidalAlbum: tidalRow.tidalAlbum,
    tidalIsrc: normalizeIsrc(tidalRow.tidalIsrc),
    validationSource,
  };
}

function validateSpotifyRows(rows) {
  return rows.map((row) => ({
    spotifyTrackId: row.spotifyTrackId ?? "",
    isrc: row.isrc ?? "",
    title: row.title ?? "",
    artist: row.artist ?? "",
    album: row.album ?? "",
  }));
}

function validateCatalogRows(rows) {
  return rows.map((row) => ({
    tidalId: row.tidalId ?? "",
    tidalTitle: row.tidalTitle ?? "",
    tidalArtist: row.tidalArtist ?? "",
    tidalAlbum: row.tidalAlbum ?? "",
    tidalYear: row.tidalYear ?? "",
    tidalKey: row.tidalKey ?? "",
    tidalIsrc: row.tidalIsrc ?? "",
    metadataStatus: row.metadataStatus ?? "",
    sourceUrl: row.sourceUrl ?? row.source ?? "",
  }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const spotifyRows = validateSpotifyRows(await readCsv(args.spotifyCsv));
  const catalogRows = validateCatalogRows(await readCsv(args.tidalCatalog));

  const tidalByIsrc = new Map();
  const catalogWithoutIsrc = [];

  for (const row of catalogRows) {
    const tidalIsrc = normalizeIsrc(row.tidalIsrc);
    if (!tidalIsrc) {
      catalogWithoutIsrc.push(row);
      continue;
    }
    const existing = tidalByIsrc.get(tidalIsrc) ?? [];
    existing.push(row);
    tidalByIsrc.set(tidalIsrc, existing);
  }

  const verified = [];
  const suggestions = [];
  const unmatched = [];

  for (const spotifyRow of spotifyRows) {
    const spotifyIsrc = normalizeIsrc(spotifyRow.isrc);
    if (!spotifyIsrc) {
      unmatched.push({ ...spotifyRow, reason: "missing_spotify_isrc" });
      continue;
    }

    const exactTidalRows = tidalByIsrc.get(spotifyIsrc) ?? [];
    if (exactTidalRows.length === 1) {
      verified.push(makeMappingRow(spotifyRow, exactTidalRows[0], "tidal_isrc_exact"));
      continue;
    }

    if (exactTidalRows.length > 1) {
      for (const tidalRow of exactTidalRows) {
        suggestions.push({
          ...makeMappingRow(spotifyRow, tidalRow, "duplicate_tidal_isrc_unverified"),
          suggestionReason: "duplicate_tidal_isrc",
        });
      }
      continue;
    }

    const closeRows = catalogWithoutIsrc.filter((tidalRow) => isCloseSuggestion(spotifyRow, tidalRow));
    if (closeRows.length > 0) {
      for (const tidalRow of closeRows) {
        suggestions.push({
          ...makeMappingRow(spotifyRow, tidalRow, "title_artist_suggestion_unverified"),
          suggestionReason: "no_tidal_isrc_title_artist_close",
        });
      }
      continue;
    }

    unmatched.push({ ...spotifyRow, reason: "no_tidal_isrc_match" });
  }

  await mkdir(OUTPUT_DIR, { recursive: true });
  await writeCsv(VERIFIED_CSV, VERIFIED_HEADERS, verified);
  await writeCsv(SUGGESTIONS_CSV, SUGGESTION_HEADERS, suggestions);
  await writeCsv(UNMATCHED_CSV, UNMATCHED_HEADERS, unmatched);

  console.log(`Spotify CSV: ${args.spotifyCsv}`);
  console.log(`TIDAL catalog: ${args.tidalCatalog}`);
  console.log(`Spotify rows: ${spotifyRows.length}`);
  console.log(`TIDAL catalog rows: ${catalogRows.length}`);
  console.log(`Verified ISRC mappings: ${verified.length}`);
  console.log(`Suggestions only: ${suggestions.length}`);
  console.log(`Unmatched: ${unmatched.length}`);
  console.log(`Wrote ${VERIFIED_CSV}`);
  console.log(`Wrote ${SUGGESTIONS_CSV}`);
  console.log(`Wrote ${UNMATCHED_CSV}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
