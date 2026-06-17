import { useCallback, useRef } from "react";
import { usePlayer } from "../store/PlayerContext";

function formatTime(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

export function PlayerBar() {
  const {
    ready,
    sdkLoaded,
    playerCreated,
    deviceTransferred,
    elementActivated,
    connectionState,
    deviceId,
    currentTrackUri,
    paused,
    positionMs,
    durationMs,
    error,
    queue,
    queueIndex,
    togglePlay,
    seekTo,
    next,
    previous,
    activatePlayer,
    resetPlayer,
  } = usePlayer();

  const progressRef = useRef<HTMLDivElement>(null);

  const currentTrack = queueIndex >= 0 ? queue[queueIndex] : null;

  const handleSeek = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const bar = progressRef.current;
      if (!bar || durationMs <= 0) return;
      const rect = bar.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      seekTo(Math.round(ratio * durationMs));
    },
    [durationMs, seekTo],
  );

  const pct = durationMs > 0 ? (positionMs / durationMs) * 100 : 0;

  const showDiagnostic = import.meta.env.DEV || !!error || connectionState === "error";
  const statusLabel = ready ? "connecté" : connectionState === "error" ? "erreur" : "non connecté";

  // Don't render the bar at all if SDK never initialized and no error
  if (!ready && !error && !currentTrackUri && !showDiagnostic) return null;

  const diagnosticPanel = showDiagnostic ? (
    <div className="player-diagnostic">
      <div className="player-diagnostic__row">
        <span>SDK chargé</span>
        <strong>{sdkLoaded ? "oui" : "non"}</strong>
      </div>
      <div className="player-diagnostic__row">
        <span>Player créé</span>
        <strong>{playerCreated ? "oui" : "non"}</strong>
      </div>
      <div className="player-diagnostic__row">
        <span>Device ID</span>
        <strong>{deviceId ? "présent" : "absent"}</strong>
      </div>
      <div className="player-diagnostic__row">
        <span>Device transféré</span>
        <strong>{deviceTransferred ? "oui" : "non"}</strong>
      </div>
      <div className="player-diagnostic__row">
        <span>Élément activé</span>
        <strong>{elementActivated ? "oui" : "non"}</strong>
      </div>
      <div className="player-diagnostic__row">
        <span>État</span>
        <strong>{statusLabel}</strong>
      </div>
      {error && <p className="player-diagnostic__error">{error}</p>}
      <button className="player-diagnostic__reset" onClick={activatePlayer} disabled={!playerCreated}>
        Activer le lecteur Spotify
      </button>
      <button className="player-diagnostic__reset" onClick={resetPlayer}>
        Réinitialiser le lecteur Spotify
      </button>
    </div>
  ) : null;

  // Show error banner if needed
  if (error) {
    return (
      <div className="player-bar player-bar--error">
        <span className="player-bar__error-msg">{error}</span>
        {diagnosticPanel}
      </div>
    );
  }

  const thumb = currentTrack?.album.images[currentTrack.album.images.length - 1]?.url;

  return (
    <div className="player-bar">
      {diagnosticPanel}
      {/* Progress bar (full width at top of bar) */}
      <div className="player-bar__progress" ref={progressRef} onClick={handleSeek}>
        <div className="player-bar__progress-fill" style={{ width: `${pct}%` }} />
      </div>

      <div className="player-bar__inner">
        {/* Track info */}
        <div className="player-bar__track">
          {thumb ? (
            <img className="player-bar__thumb" src={thumb} alt="" />
          ) : (
            <div className="player-bar__thumb-placeholder" />
          )}
          {currentTrack ? (
            <div className="player-bar__text">
              <span className="player-bar__name">{currentTrack.name}</span>
              <span className="player-bar__artist">
                {currentTrack.artists.map((a) => a.name).join(", ")}
              </span>
            </div>
          ) : (
            <div className="player-bar__text">
              <span className="player-bar__name player-bar__name--idle">
                Aucun morceau en lecture
              </span>
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="player-bar__controls">
          <button
            className="player-bar__btn"
            onClick={previous}
            disabled={queueIndex <= 0}
            aria-label="Précédent"
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
              <rect x="3" y="4" width="2.5" height="12" rx="0.5" />
              <path d="M16 4.5v11a.5.5 0 01-.77.42l-9-5.5a.5.5 0 010-.84l9-5.5A.5.5 0 0116 4.5z" />
            </svg>
          </button>

          <button
            className="player-bar__btn player-bar__btn--play"
            onClick={togglePlay}
            disabled={!currentTrackUri}
            aria-label={paused ? "Lecture" : "Pause"}
          >
            {paused ? (
              <svg width="22" height="22" viewBox="0 0 22 22" fill="currentColor">
                <path d="M6 3.5v15a.75.75 0 001.13.65l12-7.5a.75.75 0 000-1.3l-12-7.5A.75.75 0 006 3.5z" />
              </svg>
            ) : (
              <svg width="22" height="22" viewBox="0 0 22 22" fill="currentColor">
                <rect x="5" y="3" width="4" height="16" rx="1" />
                <rect x="13" y="3" width="4" height="16" rx="1" />
              </svg>
            )}
          </button>

          <button
            className="player-bar__btn"
            onClick={next}
            disabled={queueIndex >= queue.length - 1}
            aria-label="Suivant"
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor">
              <rect x="14.5" y="4" width="2.5" height="12" rx="0.5" />
              <path d="M4 4.5v11a.5.5 0 00.77.42l9-5.5a.5.5 0 000-.84l-9-5.5A.5.5 0 004 4.5z" />
            </svg>
          </button>
        </div>

        {/* Time */}
        <div className="player-bar__time">
          <span>{formatTime(positionMs)}</span>
          <span className="player-bar__time-sep">/</span>
          <span>{formatTime(durationMs)}</span>
        </div>
      </div>
    </div>
  );
}
