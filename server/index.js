import "dotenv/config";
import { createServer } from "node:http";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, parse } from "node:path";
import { homedir } from "node:os";

const HOST = "127.0.0.1";
const PORT = 8890;
const GETSONGBPM_SEARCH_URL = "https://api.getsongbpm.com/search/";
const SERATO_TIDAL_SOURCE = "serato_tidal";
const SERATO_TIDAL_DEFAULT_DIR = join(homedir(), "Music", "_Serato_", "Metadata", "Tidal");

let seratoTidalCache = null;

function hasServerApiKey() {
  return Boolean(process.env.GETSONGBPM_API_KEY);
}

const CAMELOT_BY_KEY = new Map([
  ["C MAJOR", "8B"],
  ["A MINOR", "8A"],
  ["G MAJOR", "9B"],
  ["E MINOR", "9A"],
  ["D MAJOR", "10B"],
  ["B MINOR", "10A"],
  ["A MAJOR", "11B"],
  ["F# MINOR", "11A"],
  ["GB MINOR", "11A"],
  ["E MAJOR", "12B"],
  ["C# MINOR", "12A"],
  ["DB MINOR", "12A"],
  ["B MAJOR", "1B"],
  ["CB MAJOR", "1B"],
  ["G# MINOR", "1A"],
  ["AB MINOR", "1A"],
  ["F# MAJOR", "2B"],
  ["GB MAJOR", "2B"],
  ["D# MINOR", "2A"],
  ["EB MINOR", "2A"],
  ["C# MAJOR", "3B"],
  ["DB MAJOR", "3B"],
  ["A# MINOR", "3A"],
  ["BB MINOR", "3A"],
  ["AB MAJOR", "4B"],
  ["G# MAJOR", "4B"],
  ["F MINOR", "4A"],
  ["EB MAJOR", "5B"],
  ["D# MAJOR", "5B"],
  ["C MINOR", "5A"],
  ["BB MAJOR", "6B"],
  ["A# MAJOR", "6B"],
  ["G MINOR", "6A"],
  ["F MAJOR", "7B"],
  ["D MINOR", "7A"],
]);

function sendJson(response, statusCode, body) {
  response.writeHead(statusCode, {
    "Access-Control-Allow-Origin": "http://127.0.0.1:8888",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

function debug(message) {
  console.log(`[Harmonic API] ${message}`);
}

function getSeratoTidalDirectory() {
  const configured = process.env.SERATO_TIDAL_METADATA_DIR?.trim();
  return {
    directory: configured || SERATO_TIDAL_DEFAULT_DIR,
    directoryConfigured: Boolean(configured),
  };
}

async function getDirectoryExists(directory) {
  try {
    const info = await stat(directory);
    return info.isDirectory();
  } catch {
    return false;
  }
}

function extractXmlTag(xml, tagName) {
  const match = xml.match(new RegExp(`<${tagName}[^>]*>\\s*([^<]*)\\s*</${tagName}>`, "i"));
  return match?.[1]?.trim() || undefined;
}

function parseSeratoBpm(value) {
  const bpm = Number.parseFloat(String(value ?? "").replace(",", "."));
  return Number.isFinite(bpm) && bpm > 0 ? bpm : undefined;
}

function normalizeSeratoTrack(filePath, fileName, xml, lastWriteTime) {
  const musicalKey = extractXmlTag(xml, "Key");
  const bpm = parseSeratoBpm(extractXmlTag(xml, "BPM"));

  return {
    tidalId: parse(filePath).name,
    bpm,
    musicalKey,
    camelotKey: musicalKey ? musicalKeyToCamelot(musicalKey) : undefined,
    source: SERATO_TIDAL_SOURCE,
    fileName,
    lastWriteTime,
  };
}

function buildSeratoSummary(tracks, totalXml = tracks.length) {
  return {
    totalXml,
    withBpm: tracks.filter((track) => typeof track.bpm === "number").length,
    withKey: tracks.filter((track) => Boolean(track.musicalKey)).length,
    withCamelot: tracks.filter((track) => Boolean(track.camelotKey)).length,
  };
}

async function scanSeratoTidalMetadata() {
  const { directory, directoryConfigured } = getSeratoTidalDirectory();
  const directoryExists = await getDirectoryExists(directory);

  if (!directoryExists) {
    seratoTidalCache = {
      loadedAt: new Date().toISOString(),
      directoryConfigured,
      directoryExists,
      tracks: [],
      summary: buildSeratoSummary([]),
    };
    return seratoTidalCache;
  }

  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    debug(`Serato TIDAL directory read error: ${error instanceof Error ? error.message : "unknown"}`);
    seratoTidalCache = {
      loadedAt: new Date().toISOString(),
      directoryConfigured,
      directoryExists: false,
      tracks: [],
      summary: buildSeratoSummary([]),
    };
    return seratoTidalCache;
  }

  const xmlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".xml"))
    .map((entry) => entry.name);

  const tracks = [];
  for (const fileName of xmlFiles) {
    const filePath = join(directory, fileName);
    try {
      const [xml, fileStats] = await Promise.all([
        readFile(filePath, "utf8"),
        stat(filePath),
      ]);
      tracks.push(normalizeSeratoTrack(filePath, fileName, xml, fileStats.mtime.toISOString()));
    } catch (error) {
      debug(`Serato TIDAL XML skipped file="${fileName}" error="${error instanceof Error ? error.message : "unknown"}"`);
    }
  }

  seratoTidalCache = {
    loadedAt: new Date().toISOString(),
    directoryConfigured,
    directoryExists,
    tracks,
    summary: buildSeratoSummary(tracks, xmlFiles.length),
  };

  debug(
    `Serato TIDAL scan totalXml=${seratoTidalCache.summary.totalXml} withBpm=${seratoTidalCache.summary.withBpm} withKey=${seratoTidalCache.summary.withKey} withCamelot=${seratoTidalCache.summary.withCamelot}`,
  );
  return seratoTidalCache;
}

async function getSeratoTidalCache(reload = false) {
  if (!seratoTidalCache || reload) {
    return scanSeratoTidalMetadata();
  }
  return seratoTidalCache;
}

function normalizeKeyName(value) {
  const normalized = String(value)
    .replace(/\u266f/g, "#")
    .replace(/\u266d/g, "b")
    .replace(/\s+/g, " ")
    .trim();

  const match = normalized.match(/^([A-Ga-g])([#b]?)(?:\s*(m|min|minor|maj|major))?$/);
  if (!match) return undefined;

  const note = `${match[1].toUpperCase()}${match[2] ? match[2].toUpperCase() : ""}`;
  const quality = match[3]?.toLowerCase();
  const mode = quality === "m" || quality === "min" || quality === "minor" ? "MINOR" : "MAJOR";
  return `${note} ${mode}`;
}

function musicalKeyToCamelot(key) {
  const normalized = normalizeKeyName(key);
  return normalized ? CAMELOT_BY_KEY.get(normalized) : undefined;
}

function cleanTrackTitle(title) {
  return String(title)
    .replace(/\s*[-\u2013\u2014]\s*(radio edit|extended mix|club mix|original mix|remix|edit|mix|version).*$/i, "")
    .replace(/\s*\((?:[^)]*(radio edit|extended mix|club mix|original mix|remix|edit|mix|version|feat\.?|ft\.?)[^)]*)\)/gi, "")
    .replace(/\s*\[(?:[^\]]*(radio edit|extended mix|club mix|original mix|remix|edit|mix|version|feat\.?|ft\.?)[^\]]*)\]/gi, "")
    .replace(/\s+(?:feat\.?|ft\.?)\s+.+$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseBpm(value) {
  const bpm = typeof value === "number" ? value : Number.parseFloat(String(value ?? "").replace(",", "."));
  return Number.isFinite(bpm) && bpm > 0 ? bpm : undefined;
}

function pickKey(candidate) {
  return candidate.key ?? candidate.song_key ?? candidate.key_of;
}

function flattenCandidates(data) {
  if (!data || typeof data !== "object") return [];

  const possibleLists = [
    data.search,
    data.songs,
    data.results,
    data.response,
  ];

  for (const list of possibleLists) {
    if (Array.isArray(list)) return list;
  }

  return [];
}

function scoreCandidate(expectedArtist, expectedTitle, candidate) {
  const artist = expectedArtist.toLowerCase();
  const title = cleanTrackTitle(expectedTitle).toLowerCase();
  const candidateArtist = String(candidate.artist_name ?? candidate.artist ?? candidate.artists ?? "").toLowerCase();
  const candidateTitle = String(candidate.song_title ?? candidate.title ?? "").toLowerCase();

  let score = 0.45;
  if (candidateArtist && (candidateArtist.includes(artist) || artist.includes(candidateArtist))) score += 0.25;
  if (candidateTitle && (candidateTitle.includes(title) || title.includes(candidateTitle))) score += 0.25;
  if (parseBpm(candidate.tempo ?? candidate.bpm)) score += 0.03;
  if (pickKey(candidate)) score += 0.02;
  return Math.min(score, 1);
}

function normalizeCandidate(artist, title, candidate) {
  const musicalKey = pickKey(candidate);
  return {
    status: "found",
    bpm: parseBpm(candidate.tempo ?? candidate.bpm),
    musicalKey,
    camelotKey: musicalKey ? musicalKeyToCamelot(musicalKey) : undefined,
    confidence: scoreCandidate(artist, title, candidate),
    source: "getsongbpm",
    rawTitle: candidate.song_title ?? candidate.title,
    rawArtist: candidate.artist_name ?? candidate.artist ?? candidate.artists,
  };
}

function uniqueQueries(artist, title) {
  const cleanedTitle = cleanTrackTitle(title);
  const originalTitle = String(title).trim();
  return Array.from(new Set([
    `${artist} ${cleanedTitle}`.trim(),
    `${artist} ${originalTitle}`.trim(),
    cleanedTitle,
    originalTitle,
  ].filter(Boolean)));
}

async function fetchGetSongBpm(query, apiKey) {
  const url = new URL(GETSONGBPM_SEARCH_URL);
  url.searchParams.set("api_key", apiKey);
  url.searchParams.set("type", "song");
  url.searchParams.set("lookup", query);

  debug(`GetSongBPM request endpoint="${url.origin}${url.pathname}" query="${query}"`);

  let response;
  try {
    response = await fetch(url, { redirect: "follow" });
  } catch (error) {
    debug(`GetSongBPM network error: ${error instanceof Error ? error.message : "unknown"}`);
    return {
      status: "error",
      message: "Erreur réseau GetSongBPM.",
      candidates: [],
    };
  }

  const contentType = response.headers.get("content-type") ?? "unknown";
  debug(`GetSongBPM response status=${response.status} content-type="${contentType}" redirected=${response.redirected}`);

  if (response.status === 401 || response.status === 403) {
    return {
      status: "error",
      message: "clé API refusée ou non autorisée",
      candidates: [],
    };
  }

  if (response.status === 404) {
    return {
      status: "not_found",
      candidates: [],
    };
  }

  if (!response.ok) {
    return {
      status: "error",
      message: `GetSongBPM HTTP ${response.status}`,
      candidates: [],
    };
  }

  if (!contentType.toLowerCase().includes("application/json")) {
    const text = await response.text().catch(() => "");
    debug(`GetSongBPM non-JSON response length=${text.length}`);
    return {
      status: "error",
      message: "GetSongBPM a renvoyé une réponse non JSON.",
      candidates: [],
    };
  }

  try {
    const json = await response.json();
    return {
      status: "ok",
      candidates: flattenCandidates(json),
    };
  } catch (error) {
    debug(`GetSongBPM JSON parse error: ${error instanceof Error ? error.message : "unknown"}`);
    return {
      status: "error",
      message: "GetSongBPM a renvoyé un JSON illisible.",
      candidates: [],
    };
  }
}

async function searchHarmonic(artist, title) {
  const apiKey = process.env.GETSONGBPM_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 503,
      body: {
        status: "not_configured",
        message: "GetSongBPM API key is not configured on the server.",
        source: "getsongbpm",
      },
    };
  }

  for (const query of uniqueQueries(artist, title)) {
    const providerResponse = await fetchGetSongBpm(query, apiKey);

    if (providerResponse.status === "error") {
      return {
        statusCode: 200,
        body: {
          status: "error",
          message: providerResponse.message,
          source: "getsongbpm",
        },
      };
    }

    if (providerResponse.status === "not_found") {
      continue;
    }

    const best = providerResponse.candidates
      .map((candidate) => ({ candidate, score: scoreCandidate(artist, title, candidate) }))
      .sort((a, b) => b.score - a.score)[0];

    if (best?.candidate) {
      const result = normalizeCandidate(artist, title, best.candidate);
      if (result.bpm || result.musicalKey) {
        return { statusCode: 200, body: result };
      }
    }
  }

  return {
    statusCode: 200,
    body: {
      status: "not_found",
      source: "getsongbpm",
    },
  };
}

const server = createServer(async (request, response) => {
  try {
    if (request.method === "OPTIONS") {
      sendJson(response, 204, {});
      return;
    }

    const url = new URL(request.url ?? "/", `http://${HOST}:${PORT}`);

    if (request.method === "GET" && url.pathname === "/api/harmonic/health") {
      sendJson(response, 200, {
        status: "ok",
        source: "getsongbpm",
        apiKeyConfigured: hasServerApiKey(),
      });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/serato-tidal/health") {
      const { directoryConfigured, directory } = getSeratoTidalDirectory();
      sendJson(response, 200, {
        status: "ok",
        source: SERATO_TIDAL_SOURCE,
        directoryConfigured,
        directoryExists: await getDirectoryExists(directory),
      });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/serato-tidal/summary") {
      const cache = await getSeratoTidalCache(url.searchParams.get("reload") === "true");
      sendJson(response, 200, {
        status: "ok",
        source: SERATO_TIDAL_SOURCE,
        ...cache.summary,
      });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/serato-tidal/metadata") {
      const cache = await getSeratoTidalCache(url.searchParams.get("reload") === "true");
      const tidalId = (
        url.searchParams.get("tidalId")
        ?? url.searchParams.get("tidalid")
        ?? url.searchParams.get("id")
      )?.trim();
      const limit = Number.parseInt(url.searchParams.get("limit") ?? "", 10);
      const matchingTracks = tidalId
        ? cache.tracks.filter((track) => track.tidalId === tidalId)
        : cache.tracks;
      const tracks = Number.isFinite(limit) && limit > 0
        ? matchingTracks.slice(0, limit)
        : matchingTracks;

      sendJson(response, 200, {
        status: "ok",
        source: SERATO_TIDAL_SOURCE,
        tracks,
      });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/serato-tidal/reload") {
      const cache = await getSeratoTidalCache(true);
      sendJson(response, 200, {
        status: "ok",
        source: SERATO_TIDAL_SOURCE,
        ...cache.summary,
      });
      return;
    }

    if (request.method !== "GET" || url.pathname !== "/api/harmonic/search") {
      sendJson(response, 404, { status: "error", message: "Route not found", source: "local" });
      return;
    }

    const artist = url.searchParams.get("artist")?.trim();
    const title = url.searchParams.get("title")?.trim();
    if (!artist || !title) {
      sendJson(response, 400, {
        status: "error",
        message: "artist and title query parameters are required.",
        source: "getsongbpm",
      });
      return;
    }

    debug(`request artist="${artist}" title="${title}"`);
    const result = await searchHarmonic(artist, title);
    sendJson(response, result.statusCode, result.body);
  } catch (error) {
    debug(`unexpected error ${error instanceof Error ? error.message : "unknown"}`);
    sendJson(response, 500, {
      status: "error",
      message: error instanceof Error ? error.message : "Unexpected server error.",
      source: "getsongbpm",
    });
  }
});

server.on("error", (error) => {
  if (error?.code === "EADDRINUSE") {
    debug(`port ${HOST}:${PORT} already in use. Stop the existing backend before starting a new one.`);
    process.exitCode = 1;
    return;
  }

  debug(`server error ${error instanceof Error ? error.message : "unknown"}`);
  process.exitCode = 1;
});

server.listen(PORT, HOST, () => {
  debug(`Server listening on http://${HOST}:${PORT}`);
  debug(`GETSONGBPM_API_KEY configured: ${hasServerApiKey() ? "yes" : "no"}`);
  debug("Health route available at /api/harmonic/health");
  debug("Serato TIDAL routes available at /api/serato-tidal/health and /api/serato-tidal/summary");
});
