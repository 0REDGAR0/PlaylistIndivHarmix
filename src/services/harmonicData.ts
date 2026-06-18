import type { SpotifyTrack } from "../spotify/api";

export type HarmonicStatus =
  | "missing"
  | "serato_available"
  | "serato_unlinked"
  | "found"
  | "manual"
  | "error"
  | "not_found"
  | "not_configured";

export interface HarmonicDataResult {
  bpm?: number;
  musicalKey?: string;
  camelotKey?: string;
  source: "manual" | "getsongbpm" | "serato_tidal" | "unknown";
  confidence?: number;
  status: HarmonicStatus;
  message?: string;
}

interface HarmonicProxyResponse {
  status: "found" | "not_found" | "error" | "not_configured";
  bpm?: number;
  musicalKey?: string;
  camelotKey?: string;
  confidence?: number;
  source: "getsongbpm";
  message?: string;
  rawTitle?: string;
  rawArtist?: string;
}

export interface SeratoTidalHealth {
  status: "ok";
  source: "serato_tidal";
  directoryConfigured: boolean;
  directoryExists: boolean;
}

export interface SeratoTidalSummary {
  status: "ok";
  source: "serato_tidal";
  totalXml: number;
  withBpm: number;
  withKey: number;
  withCamelot: number;
}

export interface SeratoTidalMetadata {
  tidalId: string;
  bpm?: number;
  musicalKey?: string;
  camelotKey?: string;
  source: "serato_tidal";
  fileName: string;
  lastWriteTime?: string;
}

interface SeratoTidalMetadataResponse {
  status: "ok";
  source: "serato_tidal";
  tracks: SeratoTidalMetadata[];
}

const HARMONIC_PROXY_URL = "http://127.0.0.1:8890/api/harmonic/search";
const SERATO_TIDAL_HEALTH_URL = "http://127.0.0.1:8890/api/serato-tidal/health";
const SERATO_TIDAL_SUMMARY_URL = "http://127.0.0.1:8890/api/serato-tidal/summary";
const SERATO_TIDAL_METADATA_URL = "http://127.0.0.1:8890/api/serato-tidal/metadata";
const CACHE_PREFIX = "playlist_indiv_harmix_harmonic_data_";
export const GETSONGBPM_ENABLED = false;

// Future source prepared for Serato TIDAL analyses.
// Automatic Spotify -> Serato TIDAL matching requires a known equivalent TIDAL ID
// or a Serato data source that includes title/artist metadata. Do not match by
// title/artist heuristics here.
export const SERATO_TIDAL_HARMONIC_SOURCE = "serato_tidal" as const;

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

function debugHarmonic(message: string): void {
  if (import.meta.env.DEV) {
    console.debug(`[HarmonicData] ${message}`);
  }
}

export function isHarmonicLookupConfigured(): boolean {
  return GETSONGBPM_ENABLED;
}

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

function resultFromProxy(data: HarmonicProxyResponse): HarmonicDataResult {
  if (data.status === "not_configured") {
    return {
      source: "getsongbpm",
      status: "not_configured",
      message: data.message ?? "GetSongBPM non configuré côté serveur.",
    };
  }

  if (data.status === "error") {
    return {
      source: "getsongbpm",
      status: "error",
      message: data.message ?? "Erreur serveur GetSongBPM.",
    };
  }

  if (data.status === "not_found") {
    return {
      source: "getsongbpm",
      status: "not_found",
      message: data.message ?? "Aucune donnée BPM/gamme trouvée sur GetSongBPM.",
    };
  }

  return {
    bpm: data.bpm,
    musicalKey: data.musicalKey,
    camelotKey: data.camelotKey ?? (data.musicalKey ? musicalKeyToCamelot(data.musicalKey) : undefined),
    source: "getsongbpm",
    confidence: data.confidence,
    status: "found",
  };
}

async function fetchFromLocalProxy(track: SpotifyTrack): Promise<HarmonicDataResult> {
  const artist = track.artists[0]?.name.trim();
  if (!artist || !track.name.trim()) {
    return {
      source: "getsongbpm",
      status: "error",
      message: "Artiste ou titre manquant pour la recherche BPM/gamme.",
    };
  }

  const url = new URL(HARMONIC_PROXY_URL);
  url.searchParams.set("artist", artist);
  url.searchParams.set("title", track.name.trim());

  debugHarmonic(`proxy search for track ${track.id}`);
  let response: Response;
  try {
    response = await fetch(url.toString());
  } catch {
    return {
      source: "getsongbpm",
      status: "error",
      message: "Serveur local GetSongBPM indisponible. Lance le backend local.",
    };
  }

  const data = await response.json().catch(() => null) as HarmonicProxyResponse | null;
  if (!data) {
    return {
      source: "getsongbpm",
      status: "error",
      message: `Réponse serveur GetSongBPM invalide (${response.status}).`,
    };
  }

  return resultFromProxy(data);
}

export async function searchHarmonicData(track: SpotifyTrack, force = false): Promise<HarmonicDataResult> {
  if (!GETSONGBPM_ENABLED) {
    return {
      source: "serato_tidal",
      status: "serato_unlinked",
      message: "Association Serato TIDAL requise avant application BPM/gamme.",
    };
  }

  if (!force) {
    const cached = readCachedResult(track.id);
    if (cached) {
      debugHarmonic(`cache hit for track ${track.id}`);
      return cached;
    }
  }

  const result = await fetchFromLocalProxy(track);
  if (result.status === "found" || result.status === "not_found") {
    writeCachedResult(track.id, result);
  }
  return result;
}

export async function fetchSeratoTidalHealth(): Promise<SeratoTidalHealth> {
  const response = await fetch(SERATO_TIDAL_HEALTH_URL);
  const data = await response.json().catch(() => null) as SeratoTidalHealth | null;
  if (!response.ok || !data || data.source !== SERATO_TIDAL_HARMONIC_SOURCE) {
    throw new Error("Réponse Serato TIDAL invalide.");
  }
  return data;
}

export async function fetchSeratoTidalSummary(reload = false): Promise<SeratoTidalSummary> {
  const url = new URL(SERATO_TIDAL_SUMMARY_URL);
  if (reload) url.searchParams.set("reload", "true");

  const response = await fetch(url.toString());
  const data = await response.json().catch(() => null) as SeratoTidalSummary | null;
  if (!response.ok || !data || data.source !== SERATO_TIDAL_HARMONIC_SOURCE) {
    throw new Error("Résumé Serato TIDAL invalide.");
  }
  return data;
}

export async function fetchSeratoTidalMetadataById(tidalId: string): Promise<SeratoTidalMetadata | null> {
  const cleanTidalId = tidalId.trim();
  if (!cleanTidalId) return null;

  const url = new URL(SERATO_TIDAL_METADATA_URL);
  url.searchParams.set("tidalId", cleanTidalId);

  const response = await fetch(url.toString());
  const data = await response.json().catch(() => null) as SeratoTidalMetadataResponse | null;
  if (!response.ok || !data || data.source !== SERATO_TIDAL_HARMONIC_SOURCE) {
    throw new Error("Recherche Serato TIDAL invalide.");
  }
  return data.tracks[0] ?? null;
}
