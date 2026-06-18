import { getAccessToken } from "./auth";

const BASE = "https://api.spotify.com/v1";
export const PLAYLISTS_RATE_LIMIT_KEY = "spotify_rate_limit_me_playlists_until";
const PLAYLISTS_MANUAL_RATE_LIMIT_KEY = "spotify_rate_limit_me_playlists_manual_block";
const PLAYLISTS_RATE_LIMIT_SINCE_KEY = "spotify_rate_limit_me_playlists_since";

interface FetchAllPlaylistsOptions {
  force?: boolean;
}

export class SpotifyRateLimitError extends Error {
  readonly retryAfterSeconds: number | null;
  readonly cooldownSeconds: number;
  readonly manualBlock: boolean;

  constructor(retryAfterSeconds: number | null, manualBlock = false) {
    const cooldownSeconds = retryAfterSeconds ?? 60;
    const message = manualBlock
      ? "Spotify limite temporairement les requêtes et n'a pas indiqué de délai. Attends plusieurs minutes avant de réessayer."
      : retryAfterSeconds
        ? `Spotify limite temporairement les requêtes. Réessaie dans ${retryAfterSeconds} seconde${retryAfterSeconds !== 1 ? "s" : ""}.`
        : "Spotify limite temporairement les requêtes. Attends une minute avant de réessayer.";

    super(message);
    this.name = "SpotifyRateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
    this.cooldownSeconds = cooldownSeconds;
    this.manualBlock = manualBlock;
  }
}

function debugSpotify(message: string) {
  if (import.meta.env.DEV) {
    console.debug(message);
  }
}

function parseRetryAfterSeconds(retryAfter: string | null): number | null {
  if (!retryAfter) return null;

  const seconds = Number.parseInt(retryAfter, 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

export function getPlaylistsRateLimitRemainingSeconds(): number {
  const rawUntil = sessionStorage.getItem(PLAYLISTS_RATE_LIMIT_KEY);
  const until = Number(rawUntil ?? "0");

  if (!Number.isFinite(until) || until <= Date.now()) {
    sessionStorage.removeItem(PLAYLISTS_RATE_LIMIT_KEY);
    return 0;
  }

  return Math.max(1, Math.ceil((until - Date.now()) / 1000));
}

export function isPlaylistsManualRateLimitBlocked(): boolean {
  return sessionStorage.getItem(PLAYLISTS_MANUAL_RATE_LIMIT_KEY) === "true";
}

export function storePlaylistsRateLimitCooldown(seconds: number): void {
  sessionStorage.setItem(PLAYLISTS_RATE_LIMIT_KEY, String(Date.now() + seconds * 1000));
  sessionStorage.removeItem(PLAYLISTS_MANUAL_RATE_LIMIT_KEY);
  sessionStorage.removeItem(PLAYLISTS_RATE_LIMIT_SINCE_KEY);
}

function storePlaylistsManualRateLimitBlock(): void {
  sessionStorage.setItem(PLAYLISTS_MANUAL_RATE_LIMIT_KEY, "true");
  sessionStorage.setItem(PLAYLISTS_RATE_LIMIT_SINCE_KEY, String(Date.now()));
  sessionStorage.removeItem(PLAYLISTS_RATE_LIMIT_KEY);
}

export function storePlaylistsRateLimitFromResponse(retryAfterHeader: string | null): void {
  const retryAfterSeconds = parseRetryAfterSeconds(retryAfterHeader);
  if (retryAfterSeconds) {
    debugSpotify("[Spotify API] 429 with Retry-After");
    storePlaylistsRateLimitCooldown(retryAfterSeconds);
    return;
  }

  debugSpotify("[Spotify API] 429 without Retry-After, manual block enabled");
  storePlaylistsManualRateLimitBlock();
}

export function clearPlaylistsRateLimitState(): void {
  sessionStorage.removeItem(PLAYLISTS_RATE_LIMIT_KEY);
  sessionStorage.removeItem(PLAYLISTS_MANUAL_RATE_LIMIT_KEY);
  sessionStorage.removeItem(PLAYLISTS_RATE_LIMIT_SINCE_KEY);
}

export function clearPlaylistsRateLimitCooldown(): void {
  clearPlaylistsRateLimitState();
}

function isMePlaylistsUrl(url: string): boolean {
  try {
    const parsedUrl = new URL(url);
    return parsedUrl.hostname === "api.spotify.com" && parsedUrl.pathname === "/v1/me/playlists";
  } catch {
    return url.includes("/v1/me/playlists");
  }
}

async function getSpotifyErrorMessage(res: Response, url: string): Promise<string> {
  if (res.status === 429) {
    const retryAfterHeader = res.headers.get("Retry-After");
    const retryAfterSeconds = parseRetryAfterSeconds(retryAfterHeader);

    if (isMePlaylistsUrl(url)) {
      storePlaylistsRateLimitFromResponse(retryAfterHeader);
    }

    throw new SpotifyRateLimitError(retryAfterSeconds, !retryAfterSeconds);
  }

  let message = `${res.status} ${res.statusText}`;
  try {
    const data = await res.json();
    const spotifyMessage = data?.error?.message ?? data?.error_description;
    if (spotifyMessage) message = `${message} - ${spotifyMessage}`;
  } catch {
    // Keep the status text if Spotify did not return JSON.
  }
  return `Erreur Spotify API : ${message}`;
}

async function fetchWithToken(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();
  if (!token) throw new Error("Not authenticated");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(url, {
    ...init,
    headers,
  });

  if (!res.ok) {
    const message = await getSpotifyErrorMessage(res, url);
    throw new Error(message);
  }

  return res;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SpotifyImage {
  url: string;
  width: number | null;
  height: number | null;
}

export interface SpotifyPlaylist {
  id: string;
  name: string;
  images: SpotifyImage[];
  tracks: { total: number };
}

export interface SpotifyArtist {
  id: string;
  name: string;
}

export interface SpotifyAlbum {
  id: string;
  name: string;
  images: SpotifyImage[];
}

export interface SpotifyExternalIds {
  isrc?: string;
}

export interface SpotifyTrack {
  id: string;
  name: string;
  artists: SpotifyArtist[];
  album: SpotifyAlbum;
  duration_ms: number;
  uri: string;
  external_ids?: SpotifyExternalIds;
  isrc?: string;
  bpm?: number;
  musicalKey?: string;
  camelotKey?: string;
  harmonicSource?: "manual" | "getsongbpm" | "serato_tidal" | "unknown";
  harmonicConfidence?: number;
  harmonicStatus?:
    | "missing"
    | "serato_available"
    | "serato_unlinked"
    | "found"
    | "manual"
    | "error"
    | "not_found"
    | "not_configured";
}

export interface SpotifyUser {
  id: string;
  display_name: string | null;
}

export interface CreatedSpotifyPlaylist {
  id: string;
  name: string;
  external_urls: {
    spotify: string;
  };
}

// ---------------------------------------------------------------------------
// Playlists
// ---------------------------------------------------------------------------

export async function fetchCurrentUser(): Promise<SpotifyUser> {
  const res = await fetchWithToken(`${BASE}/me`);
  return res.json();
}

export async function fetchAllPlaylists(
  options: FetchAllPlaylistsOptions = {},
): Promise<SpotifyPlaylist[]> {
  if (!options.force) {
    const rateLimitRemainingSeconds = getPlaylistsRateLimitRemainingSeconds();
    if (rateLimitRemainingSeconds > 0) {
      debugSpotify("[Spotify API] skip /me/playlists: cooldown active");
      throw new SpotifyRateLimitError(rateLimitRemainingSeconds);
    }

    if (isPlaylistsManualRateLimitBlocked()) {
      debugSpotify("[Spotify API] skip /me/playlists: manual block active");
      throw new SpotifyRateLimitError(null, true);
    }
  }

  debugSpotify("fetchAllPlaylists start");
  const playlists: SpotifyPlaylist[] = [];
  let url: string | null = `${BASE}/me/playlists?limit=50`;

  while (url) {
    const res = await fetchWithToken(url);
    const data = await res.json();
    playlists.push(...data.items);
    url = data.next;
  }

  if (options.force) {
    clearPlaylistsRateLimitState();
  }

  return playlists;
}

export async function createPlaylist(
  userId: string,
  name: string,
  isPublic: boolean,
): Promise<CreatedSpotifyPlaylist> {
  const res = await fetchWithToken(`${BASE}/users/${userId}/playlists`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      public: isPublic,
      description: "Playlist exportee depuis PlaylistIndivHarmix. La playlist originale n'a pas ete modifiee.",
    }),
  });

  return res.json();
}

export async function addTracksToPlaylist(playlistId: string, uris: string[]): Promise<void> {
  for (let i = 0; i < uris.length; i += 100) {
    const chunk = uris.slice(i, i + 100);
    await fetchWithToken(`${BASE}/playlists/${playlistId}/tracks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ uris: chunk }),
    });
  }
}

// ---------------------------------------------------------------------------
// Playback
// ---------------------------------------------------------------------------

export async function transferPlayback(deviceId: string, play = false): Promise<void> {
  const token = await getAccessToken();
  if (!token) throw new Error("Not authenticated");

  const res = await fetch(`${BASE}/me/player`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ device_ids: [deviceId], play }),
  });

  if (!res.ok && res.status !== 204) {
    const message = await getSpotifyErrorMessage(res, `${BASE}/me/player`);
    throw new Error(`Transfert de lecture impossible : ${message}`);
  }
}

export async function playTrack(deviceId: string, uri: string): Promise<void> {
  const token = await getAccessToken();
  if (!token) throw new Error("Not authenticated");

  const url = `${BASE}/me/player/play?device_id=${encodeURIComponent(deviceId)}`;
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ uris: [uri] }),
  });

  if (!res.ok && res.status !== 204) {
    const message = await getSpotifyErrorMessage(res, url);
    throw new Error(`Lecture impossible : ${message}`);
  }
}

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------

export async function fetchPlaylistTracks(playlistId: string): Promise<SpotifyTrack[]> {
  const tracks: SpotifyTrack[] = [];
  let url: string | null =
    `${BASE}/playlists/${playlistId}/tracks?limit=100&fields=next,items(track(id,name,uri,duration_ms,external_ids,artists(id,name),album(id,name,images)))`;

  while (url) {
    const res = await fetchWithToken(url);
    const data = await res.json();

    for (const item of data.items) {
      // Podcast episodes or local files have null track.
      if (item.track && item.track.id) {
        tracks.push({
          ...item.track,
          isrc: item.track.external_ids?.isrc,
        });
      }
    }

    url = data.next;
  }

  return tracks;
}
