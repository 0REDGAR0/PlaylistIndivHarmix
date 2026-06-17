import type { SpotifyTrack } from "../spotify/api";

type HarmonicStatus = "missing" | "found" | "manual" | "not_found" | "not_configured";

export interface HarmonicDataResult {
  bpm?: number;
  musicalKey?: string;
  camelotKey?: string;
  source: "manual" | "getsongbpm" | "unknown";
  confidence?: number;
  status: HarmonicStatus;
  message?: string;
}

interface GetSongBpmCandidate {
  tempo?: string | number;
  bpm?: string | number;
  key?: string;
  song_key?: string;
  key_of?: string;
  title?: string;
  song_title?: string;
  artist?: string;
  artist_name?: string;
  artists?: string;
}

const GETSONGBPM_SEARCH_URL = "https://api.getsongbpm.com/search/";
const CACHE_PREFIX = "playlist_indiv_harmix_harmonic_data_";

const CAMELOT_BY_KEY = new Map<string, string>([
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

function cacheKey(trackId: string): string {
  return `${CACHE_PREFIX}${trackId}`;
}

function readCachedResult(trackId: string): HarmonicDataResult | null {
  try {
    const raw = sessionStorage.getItem(cacheKey(trackId));
    return raw ? JSON.parse(raw) as HarmonicDataResult : null;
  } catch {
    return null;
  }
}

function writeCachedResult(trackId: string, result: HarmonicDataResult): void {
  try {
    sessionStorage.setItem(cacheKey(trackId), JSON.stringify(result));
  } catch {
    // Cache is an optimization only.
  }
}

function normalizeKeyName(value: string): string | undefined {
  const normalized = value
    .replace(/♯/g, "#")
    .replace(/♭/g, "b")
    .replace(/\s+/g, " ")
    .trim();

  const match = normalized.match(/^([A-Ga-g])([#b]?)(?:\s*(m|min|minor|maj|major))?$/);
  if (!match) return undefined;

  const note = `${match[1].toUpperCase()}${match[2] ? match[2].toUpperCase() : ""}`;
  const quality = match[3]?.toLowerCase();
  const mode = quality === "m" || quality === "min" || quality === "minor" ? "MINOR" : "MAJOR";
  return `${note} ${mode}`;
}

export function musicalKeyToCamelot(key: string): string | undefined {
  const normalized = normalizeKeyName(key);
  if (!normalized) return undefined;
  return CAMELOT_BY_KEY.get(normalized);
}

function cleanTrackTitle(title: string): string {
  return title
    .replace(/\s*[-–—]\s*(radio edit|extended mix|club mix|original mix|remix|edit|mix|version).*$/i, "")
    .replace(/\s*\((?:[^)]*(radio edit|extended mix|club mix|original mix|remix|edit|mix|version|feat\.?|ft\.?)[^)]*)\)/gi, "")
    .replace(/\s*\[(?:[^\]]*(radio edit|extended mix|club mix|original mix|remix|edit|mix|version|feat\.?|ft\.?)[^\]]*)\]/gi, "")
    .replace(/\s+(?:feat\.?|ft\.?)\s+.+$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function uniqueQueries(track: SpotifyTrack): string[] {
  const artist = track.artists[0]?.name.trim() ?? "";
  const cleanedTitle = cleanTrackTitle(track.name);
  const originalTitle = track.name.trim();

  return Array.from(new Set([
    `${artist} ${cleanedTitle}`.trim(),
    `${artist} ${originalTitle}`.trim(),
    cleanedTitle,
    originalTitle,
  ].filter(Boolean)));
}

function parseBpm(value: unknown): number | undefined {
  const bpm = typeof value === "number" ? value : Number.parseFloat(String(value ?? "").replace(",", "."));
  return Number.isFinite(bpm) && bpm > 0 ? bpm : undefined;
}

function pickKey(candidate: GetSongBpmCandidate): string | undefined {
  return candidate.key ?? candidate.song_key ?? candidate.key_of;
}

function flattenCandidates(data: unknown): GetSongBpmCandidate[] {
  if (!data || typeof data !== "object") return [];

  const root = data as Record<string, unknown>;
  const possibleLists = [
    root.search,
    root.songs,
    root.results,
    root.response,
  ];

  for (const list of possibleLists) {
    if (Array.isArray(list)) return list as GetSongBpmCandidate[];
  }

  return [];
}

function scoreCandidate(track: SpotifyTrack, candidate: GetSongBpmCandidate): number {
  const expectedArtist = track.artists[0]?.name.toLowerCase() ?? "";
  const expectedTitle = cleanTrackTitle(track.name).toLowerCase();
  const candidateArtist = String(candidate.artist_name ?? candidate.artist ?? candidate.artists ?? "").toLowerCase();
  const candidateTitle = String(candidate.song_title ?? candidate.title ?? "").toLowerCase();

  let score = 0.45;
  if (candidateArtist.includes(expectedArtist) || expectedArtist.includes(candidateArtist)) score += 0.25;
  if (candidateTitle.includes(expectedTitle) || expectedTitle.includes(candidateTitle)) score += 0.25;
  if (parseBpm(candidate.tempo ?? candidate.bpm)) score += 0.03;
  if (pickKey(candidate)) score += 0.02;
  return Math.min(score, 1);
}

function resultFromCandidate(track: SpotifyTrack, candidate: GetSongBpmCandidate): HarmonicDataResult {
  const musicalKey = pickKey(candidate);
  return {
    bpm: parseBpm(candidate.tempo ?? candidate.bpm),
    musicalKey,
    camelotKey: musicalKey ? musicalKeyToCamelot(musicalKey) : undefined,
    source: "getsongbpm",
    confidence: scoreCandidate(track, candidate),
    status: "found",
  };
}

async function fetchGetSongBpm(query: string, apiKey: string): Promise<GetSongBpmCandidate[]> {
  const url = new URL(GETSONGBPM_SEARCH_URL);
  url.searchParams.set("api_key", apiKey);
  url.searchParams.set("type", "song");
  url.searchParams.set("lookup", query);

  const response = await fetch(url.toString());
  if (!response.ok) {
    throw new Error(`GetSongBPM a répondu ${response.status} ${response.statusText}`);
  }

  return flattenCandidates(await response.json());
}

export async function searchHarmonicData(track: SpotifyTrack, force = false): Promise<HarmonicDataResult> {
  if (!force) {
    const cached = readCachedResult(track.id);
    if (cached) return cached;
  }

  const apiKey = import.meta.env.VITE_GETSONGBPM_API_KEY as string | undefined;

  if (!apiKey) {
    return {
      source: "unknown",
      status: "not_configured",
      message: "Récupération automatique non configurée : VITE_GETSONGBPM_API_KEY est absente.",
    };
  }

  try {
    for (const query of uniqueQueries(track)) {
      const candidates = await fetchGetSongBpm(query, apiKey);
      const best = candidates
        .map((candidate) => ({ candidate, score: scoreCandidate(track, candidate) }))
        .sort((a, b) => b.score - a.score)[0];

      if (best?.candidate) {
        const result = resultFromCandidate(track, best.candidate);
        if (result.bpm || result.musicalKey) {
          writeCachedResult(track.id, result);
          return result;
        }
      }
    }

    const result: HarmonicDataResult = {
      source: "getsongbpm",
      status: "not_found",
      message: "Aucune donnée BPM/gamme trouvée sur GetSongBPM.",
    };
    writeCachedResult(track.id, result);
    return result;
  } catch (error) {
    return {
      source: "getsongbpm",
      status: "not_found",
      message: error instanceof Error ? error.message : "Erreur GetSongBPM inconnue.",
    };
  }
}
