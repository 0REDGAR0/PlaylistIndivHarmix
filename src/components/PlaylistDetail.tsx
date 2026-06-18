import { useEffect, useState } from "react";
import { fetchPlaylistTracks, type SpotifyPlaylist, type SpotifyTrack } from "../spotify/api";
import { useTrackStore } from "../store/TrackContext";
import { usePlayer } from "../store/PlayerContext";

interface Props {
  playlist: SpotifyPlaylist;
  onBack: () => void;
  onStartSorting?: () => void;
}

function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

function formatHarmonic(track: SpotifyTrack): string {
  const bpm = typeof track.bpm === "number" ? `${Math.round(track.bpm)} BPM` : "BPM --";
  const camelot = track.camelotKey ? `Camelot ${track.camelotKey}` : "Camelot --";
  const status = (() => {
    switch (track.harmonicStatus ?? "missing") {
      case "found":
        return "trouvé";
      case "manual":
        return "manuel";
      case "not_found":
        return "introuvable";
      case "not_configured":
        return "non configuré";
      case "error":
        return "erreur";
      case "missing":
      default:
        return "manquant";
    }
  })();
  return `${bpm} · ${camelot} · ${status}`;
}

const playlistTrackRequests = new Map<string, Promise<SpotifyTrack[]>>();

function fetchPlaylistTracksOnce(playlistId: string): Promise<SpotifyTrack[]> {
  const existing = playlistTrackRequests.get(playlistId);
  if (existing) return existing;

  const request = fetchPlaylistTracks(playlistId).finally(() => {
    playlistTrackRequests.delete(playlistId);
  });
  playlistTrackRequests.set(playlistId, request);
  return request;
}

export function PlaylistDetail({ playlist, onBack, onStartSorting }: Props) {
  const { tracks, playlistId, setPlaylist } = useTrackStore();
  const { play, currentTrackUri } = usePlayer();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    if (playlistId === playlist.id) {
      setError(null);
      setLoading(false);
      return () => { cancelled = true; };
    }

    setLoading(true);
    setError(null);
    fetchPlaylistTracksOnce(playlist.id)
      .then((data) => {
        if (!cancelled) setPlaylist(playlist.id, playlist.name, data);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [playlist.id, playlist.name, playlistId, setPlaylist]);

  const coverImg = playlist.images[0]?.url;

  return (
    <div className="playlist-detail">
      <div className="playlist-detail__header">
        <button className="btn-back" onClick={onBack}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
            <path d="M12.5 15L7.5 10L12.5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          Playlists
        </button>

        <div className="playlist-detail__title-row">
          {coverImg && (
            <img className="playlist-detail__cover" src={coverImg} alt={playlist.name} />
          )}
          <div>
            <h2 className="playlist-detail__name">{playlist.name}</h2>
            <span className="playlist-detail__meta">
              {loading ? "Chargement..." : `${tracks.length} titre${tracks.length !== 1 ? "s" : ""}`}
            </span>
          </div>
        </div>
        {!loading && tracks.length > 0 && onStartSorting && (
          <button className="btn-sort" onClick={onStartSorting}>
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M3 5h12M5 9h8M7 13h4" />
            </svg>
            Trier par genre
          </button>
        )}
      </div>

      {error && <p className="status-msg error">Erreur : {error}</p>}
      {loading && !error && <p className="status-msg">Chargement des morceaux...</p>}

      {!loading && !error && (
        <div className="track-list">
          <div className="track-list__header-row">
            <span className="track-list__col-num">#</span>
            <span className="track-list__col-title">Titre</span>
            <span className="track-list__col-album">Album</span>
            <span className="track-list__col-harmonic">BPM / Camelot</span>
            <span className="track-list__col-duration">Durée</span>
          </div>

          {tracks.map((track, i) => {
            const thumb = track.album.images[track.album.images.length - 1]?.url;
            const isPlaying = currentTrackUri === track.uri;
            return (
              <div
                key={`${track.id}-${i}`}
                className={`track-row${isPlaying ? " track-row--active" : ""}`}
                onClick={() => play(tracks, i)}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    play(tracks, i);
                  }
                }}
              >
                <span className="track-row__num">
                  {isPlaying ? (
                    <span className="track-row__playing-icon">
                      <span /><span /><span />
                    </span>
                  ) : (
                    i + 1
                  )}
                </span>
                <div className="track-row__title-cell">
                  {thumb ? (
                    <img className="track-row__thumb" src={thumb} alt="" loading="lazy" />
                  ) : (
                    <div className="track-row__thumb-placeholder" />
                  )}
                  <div className="track-row__text">
                    <span className="track-row__name">{track.name}</span>
                    <span className="track-row__artists">
                      {track.artists.map((a) => a.name).join(", ")}
                    </span>
                  </div>
                </div>
                <span className="track-row__album">{track.album.name}</span>
                <span className="track-row__harmonic">{formatHarmonic(track)}</span>
                <span className="track-row__duration">{formatDuration(track.duration_ms)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
