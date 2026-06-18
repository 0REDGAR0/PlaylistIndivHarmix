import { useEffect, useState } from "react";
import {
  clearPlaylistsRateLimitState,
  fetchAllPlaylists,
  getPlaylistsRateLimitRemainingSeconds,
  isPlaylistsManualRateLimitBlocked,
  SpotifyRateLimitError,
  type SpotifyPlaylist,
} from "../spotify/api";

interface Props {
  userId: string;
  onSelect: (playlist: SpotifyPlaylist) => void;
}

const PLAYLIST_CACHE_KEY = "playlistindivharmix_playlists_cache_v1";

interface PlaylistCache {
  userId: string;
  playlists: SpotifyPlaylist[];
}

type RateLimitState =
  | { kind: "cooldown"; seconds: number; message: string }
  | { kind: "manual"; message: string }
  | { kind: "retry"; message: string }
  | null;

let memoryCache: PlaylistCache | null = null;
let inFlightRequest: { userId: string; promise: Promise<SpotifyPlaylist[]> } | null = null;

function debugPlaylists(message: string) {
  if (import.meta.env.DEV) {
    console.debug(`[PlaylistGrid] ${message}`);
  }
}

function readSessionCache(userId: string): SpotifyPlaylist[] | null {
  try {
    const raw = sessionStorage.getItem(PLAYLIST_CACHE_KEY);
    if (!raw) return null;

    const cached = JSON.parse(raw) as PlaylistCache;
    if (cached.userId !== userId) return null;
    const playlists = dedupePlaylists(cached.playlists);
    memoryCache = { userId, playlists };
    return playlists;
  } catch {
    return null;
  }
}

function writeSessionCache(userId: string, playlists: SpotifyPlaylist[]) {
  const dedupedPlaylists = dedupePlaylists(playlists);
  memoryCache = { userId, playlists: dedupedPlaylists };
  try {
    sessionStorage.setItem(PLAYLIST_CACHE_KEY, JSON.stringify(memoryCache));
  } catch {
    // Non-critical: keep the in-memory cache for this tab.
  }
}

function dedupePlaylists(playlists: SpotifyPlaylist[]): SpotifyPlaylist[] {
  const seen = new Set<string>();
  const deduped: SpotifyPlaylist[] = [];

  for (const playlist of playlists) {
    if (seen.has(playlist.id)) {
      debugPlaylists(`duplicate playlist ignored: ${playlist.id}`);
      continue;
    }
    seen.add(playlist.id);
    deduped.push(playlist);
  }

  return deduped;
}

export function clearPlaylistGridCache() {
  memoryCache = null;
  inFlightRequest = null;
  sessionStorage.removeItem(PLAYLIST_CACHE_KEY);
  clearPlaylistsRateLimitState();
}

function getCachedPlaylists(userId: string): SpotifyPlaylist[] | null {
  if (memoryCache?.userId === userId) {
    return dedupePlaylists(memoryCache.playlists);
  }
  return readSessionCache(userId);
}

function getCooldownMessage(seconds: number): string {
  return `Spotify limite temporairement les requêtes. Réessaie dans ${seconds} seconde${seconds !== 1 ? "s" : ""}.`;
}

function getManualBlockMessage(): string {
  return "Spotify limite temporairement les requêtes et n'a pas indiqué de délai. Attends plusieurs minutes avant de réessayer.";
}

function getRateLimitState(): RateLimitState {
  const remainingSeconds = getPlaylistsRateLimitRemainingSeconds();
  if (remainingSeconds > 0) {
    return {
      kind: "cooldown",
      seconds: remainingSeconds,
      message: getCooldownMessage(remainingSeconds),
    };
  }

  if (isPlaylistsManualRateLimitBlocked()) {
    return {
      kind: "manual",
      message: getManualBlockMessage(),
    };
  }

  return null;
}

function loadPlaylistsOnce(userId: string, force = false): Promise<SpotifyPlaylist[] | null> {
  debugPlaylists("loadPlaylistsOnce start");

  if (!force) {
    const rateLimitState = getRateLimitState();
    if (rateLimitState?.kind === "cooldown") {
      inFlightRequest = null;
      debugPlaylists("skip fetch: Retry-After cooldown active");
      return Promise.resolve(null);
    }
    if (rateLimitState?.kind === "manual") {
      inFlightRequest = null;
      debugPlaylists("skip fetch: manual rate-limit block active");
      return Promise.resolve(null);
    }

    const cached = getCachedPlaylists(userId);
    if (cached) {
      debugPlaylists("using cached playlists");
      return Promise.resolve(cached);
    }

    if (inFlightRequest?.userId === userId) {
      debugPlaylists("skip fetch: request already in flight");
      return inFlightRequest.promise;
    }
  }

  debugPlaylists(force ? "manual retry requested" : "fetch /me/playlists");
  const promise = fetchAllPlaylists({ force })
    .then((playlists) => {
      writeSessionCache(userId, playlists);
      return playlists;
    })
    .catch((err: unknown) => {
      if (err instanceof SpotifyRateLimitError) {
        inFlightRequest = null;
      }
      throw err;
    })
    .finally(() => {
      if (inFlightRequest?.userId === userId) {
        inFlightRequest = null;
      }
    });

  if (!force) {
    inFlightRequest = { userId, promise };
  }
  return promise;
}

export function PlaylistGrid({ userId, onSelect }: Props) {
  const cachedPlaylists = getCachedPlaylists(userId);
  const [playlists, setPlaylists] = useState<SpotifyPlaylist[]>(cachedPlaylists ?? []);
  const [loading, setLoading] = useState(!cachedPlaylists);
  const [error, setError] = useState<string | null>(null);
  const [rateLimitState, setRateLimitState] = useState<RateLimitState>(getRateLimitState);
  const [showCacheNotice, setShowCacheNotice] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const cached = getCachedPlaylists(userId);
    const currentRateLimitState = getRateLimitState();
    setRateLimitState(currentRateLimitState);

    if (cached) {
      debugPlaylists("using cached playlists");
      setPlaylists(cached);
      setShowCacheNotice(!!currentRateLimitState);
      setLoading(false);
      setError(null);
      return () => { cancelled = true; };
    }

    if (currentRateLimitState) {
      if (currentRateLimitState.kind === "cooldown") {
        debugPlaylists("skip fetch: Retry-After cooldown active");
      } else {
        debugPlaylists("skip fetch: manual rate-limit block active");
      }
      inFlightRequest = null;
      setLoading(false);
      setError(null);
      return () => { cancelled = true; };
    }

    setLoading(true);
    setError(null);
    setShowCacheNotice(false);
    loadPlaylistsOnce(userId)
      .then((data) => {
        if (cancelled || !data) return;
        setPlaylists(data);
        setRateLimitState(null);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setRateLimitState(getRateLimitState());
        setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [userId]);

  useEffect(() => {
    if (rateLimitState?.kind !== "cooldown") return;

    const interval = setInterval(() => {
      const remainingSeconds = getPlaylistsRateLimitRemainingSeconds();
      if (remainingSeconds > 0) {
        setRateLimitState({
          kind: "cooldown",
          seconds: remainingSeconds,
          message: getCooldownMessage(remainingSeconds),
        });
        return;
      }

      setRateLimitState({
        kind: "retry",
        message: "Le délai indiqué par Spotify est écoulé. Réessaie manuellement.",
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [rateLimitState?.kind]);

  async function handleRetry() {
    debugPlaylists("manual retry requested");
    setLoading(true);
    setError(null);
    inFlightRequest = null;

    try {
      const data = await loadPlaylistsOnce(userId, true);
      if (!data) return;
      setPlaylists(data);
      setRateLimitState(null);
      setShowCacheNotice(false);
    } catch (err) {
      const nextRateLimitState = getRateLimitState();
      setRateLimitState(nextRateLimitState);
      setShowCacheNotice(playlists.length > 0 && !!nextRateLimitState);
      setError(err instanceof Error ? err.message : "Impossible de charger les playlists.");
    } finally {
      setLoading(false);
    }
  }

  if (loading) {
    return <p className="status-msg">Chargement des playlists...</p>;
  }

  if (rateLimitState && playlists.length === 0) {
    const retryDisabled = rateLimitState.kind === "cooldown" && rateLimitState.seconds > 0;
    return (
      <div className="rate-limit-panel">
        <p className="rate-limit-panel__message">{rateLimitState.message}</p>
        <button
          className="btn-retry"
          onClick={handleRetry}
          disabled={retryDisabled}
        >
          Réessayer de charger les playlists
        </button>
      </div>
    );
  }

  if (error && playlists.length === 0) {
    return <p className="status-msg error">Erreur : {error}</p>;
  }

  return (
    <>
      {showCacheNotice && (
        <p className="playlist-cache-notice">
          Playlists affichées depuis le cache. Spotify limite temporairement les nouvelles requêtes.
        </p>
      )}
      <div className="playlist-grid">
        {playlists.map((pl) => {
          const img = pl.images[0]?.url;
          return (
            <button
              key={pl.id}
              className="playlist-card"
              onClick={() => onSelect(pl)}
            >
              <div className="playlist-card__cover">
                {img ? (
                  <img src={img} alt={pl.name} loading="lazy" />
                ) : (
                  <div className="playlist-card__placeholder" />
                )}
              </div>
              <div className="playlist-card__info">
                <span className="playlist-card__name">{pl.name}</span>
                <span className="playlist-card__count">
                  {pl.tracks.total} titre{pl.tracks.total !== 1 ? "s" : ""}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </>
  );
}
