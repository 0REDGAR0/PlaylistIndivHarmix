import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getAccessToken } from "../spotify/auth";
import { playTrack, transferPlayback } from "../spotify/api";
import type { SpotifyTrack } from "../spotify/api";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type PlayerConnectionState = "sdk-loading" | "sdk-loaded" | "connecting" | "connected" | "not-connected" | "error";

interface PlayerState {
  ready: boolean;
  sdkLoaded: boolean;
  playerCreated: boolean;
  deviceTransferred: boolean;
  elementActivated: boolean;
  connectionState: PlayerConnectionState;
  deviceId: string | null;
  currentTrackUri: string | null;
  paused: boolean;
  positionMs: number;
  durationMs: number;
  error: string | null;
  /** The list of tracks currently loaded for sequential navigation */
  queue: SpotifyTrack[];
  queueIndex: number;
  play: (tracks: SpotifyTrack[], index: number) => void;
  togglePlay: () => void;
  seekTo: (ms: number) => void;
  next: () => void;
  previous: () => void;
  activatePlayer: () => Promise<void>;
  resetPlayer: () => void;
}

const PlayerContext = createContext<PlayerState | null>(null);

// ---------------------------------------------------------------------------
// SDK script loader (idempotent)
// ---------------------------------------------------------------------------

let sdkScriptLoaded = false;

function debugPlayer(message: string) {
  if (import.meta.env.DEV) {
    console.debug(`[Spotify Player] ${message}`);
  }
}

function loadSdkScript(): Promise<void> {
  if (sdkScriptLoaded) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src="https://sdk.scdn.co/spotify-player.js"]');
    if (existing) {
      sdkScriptLoaded = true;
      resolve();
      return;
    }

    const script = document.createElement("script");
    script.src = "https://sdk.scdn.co/spotify-player.js";
    script.async = true;
    script.onload = () => {
      sdkScriptLoaded = true;
      resolve();
    };
    script.onerror = () => reject(new Error("Impossible de charger le SDK Spotify"));
    document.body.appendChild(script);
  });
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [sdkLoaded, setSdkLoaded] = useState(sdkScriptLoaded);
  const [playerCreated, setPlayerCreated] = useState(false);
  const [deviceTransferred, setDeviceTransferred] = useState(false);
  const [elementActivated, setElementActivated] = useState(false);
  const [connectionState, setConnectionState] = useState<PlayerConnectionState>("sdk-loading");
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [paused, setPaused] = useState(true);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [currentTrackUri, setCurrentTrackUri] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [queue, setQueue] = useState<SpotifyTrack[]>([]);
  const [queueIndex, setQueueIndex] = useState(-1);

  const playerRef = useRef<Spotify.Player | null>(null);
  const positionInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const [resetNonce, setResetNonce] = useState(0);
  const queueRef = useRef(queue);
  const queueIndexRef = useRef(queueIndex);
  queueRef.current = queue;
  queueIndexRef.current = queueIndex;

  // ---- Position polling ----
  const startPositionPolling = useCallback(() => {
    if (positionInterval.current) clearInterval(positionInterval.current);
    positionInterval.current = setInterval(async () => {
      const p = playerRef.current;
      if (!p) return;
      const state = await p.getCurrentState();
      if (state) {
        setPositionMs(state.position);
        setDurationMs(state.duration);
      }
    }, 500);
  }, []);

  const stopPositionPolling = useCallback(() => {
    if (positionInterval.current) {
      clearInterval(positionInterval.current);
      positionInterval.current = null;
    }
  }, []);

  // ---- Init SDK ----
  useEffect(() => {
    let destroyed = false;

    async function init() {
      try {
        setConnectionState("sdk-loading");
        await loadSdkScript();
        debugPlayer("SDK loaded");
        setSdkLoaded(true);
        setConnectionState("sdk-loaded");
      } catch (e) {
        setError((e as Error).message);
        setConnectionState("error");
        return;
      }

      // Wait for SDK ready callback if Player class not yet available
      const createPlayer = () => {
        if (destroyed) return;
        if (playerRef.current) return;
        if (!window.Spotify?.Player) {
          setError("Navigateur non compatible ou SDK Spotify indisponible.");
          setConnectionState("error");
          return;
        }

        const player = new window.Spotify.Player({
          name: "PlaylistIndivHarmix Player",
          getOAuthToken: async (cb) => {
            const token = await getAccessToken();
            if (token) {
              cb(token);
              return;
            }
            setError("Token Spotify absent ou expire. Reconnecte-toi a Spotify.");
            setConnectionState("error");
          },
          volume: 0.5,
        });
        setPlayerCreated(true);

        player.addListener("ready", ({ device_id }) => {
          if (destroyed) return;
          debugPlayer(`player ready: ${device_id}`);
          setDeviceId(device_id);
          setReady(true);
          setConnectionState("connected");
          setError(null);
          transferPlayback(device_id, true).then(() => {
            debugPlayer("device transferred");
            setDeviceTransferred(true);
          }).catch((err: Error) => {
            setError(err.message);
            setConnectionState("error");
            setDeviceTransferred(false);
          });
        });

        player.addListener("not_ready", () => {
          if (destroyed) return;
          setReady(false);
          setDeviceId(null);
          setDeviceTransferred(false);
          setConnectionState("not-connected");
        });

        player.addListener("player_state_changed", (state) => {
          if (!state || destroyed) return;
          setPaused(state.paused);
          setPositionMs(state.position);
          setDurationMs(state.duration);
          setCurrentTrackUri(state.track_window.current_track.uri);

          if (state.paused) {
            stopPositionPolling();
          } else {
            startPositionPolling();
          }
        });

        player.addListener("initialization_error", ({ message }) => {
          if (!destroyed) {
            setError(`Initialisation impossible : ${message}`);
            setConnectionState("error");
          }
        });

        player.addListener("authentication_error", ({ message }) => {
          if (!destroyed) {
            setError(`Authentification echouee : token invalide ou scope streaming insuffisant. Detail Spotify : ${message}`);
            setConnectionState("error");
          }
        });

        player.addListener("account_error", ({ message }) => {
          if (!destroyed) {
            setError(
              message.includes("premium") || message.toLowerCase().includes("premium")
                ? `Compte Spotify Premium requis pour la lecture Web Playback SDK. Detail Spotify : ${message}`
                : `Erreur de compte Spotify : ${message}`,
            );
            setConnectionState("error");
          }
        });

        player.addListener("playback_error", ({ message }) => {
          if (!destroyed) {
            setError(`Erreur de lecture Spotify : ${message}`);
            setConnectionState("error");
          }
        });

        player.addListener("autoplay_failed", () => {
          if (!destroyed) {
            debugPlayer("autoplay_failed");
            setError("Le navigateur bloque la lecture automatique. Clique sur Activer le lecteur Spotify puis relance le morceau.");
            setConnectionState("error");
          }
        });

        setConnectionState("connecting");
        player.connect()
          .then((connected) => {
            if (!destroyed && !connected) {
              setReady(false);
              setConnectionState("error");
              setError("Connexion au lecteur Spotify refusee. Verifie le navigateur, le compte Premium et l'autorisation autoplay.");
            }
          })
          .catch((err: Error) => {
            if (!destroyed) {
              setReady(false);
              setConnectionState("error");
              setError(`Connexion au lecteur Spotify impossible : ${err.message}`);
            }
          });
        playerRef.current = player;
      };

      if (window.Spotify) {
        createPlayer();
      } else {
        window.onSpotifyWebPlaybackSDKReady = createPlayer;
      }
    }

    init();

    return () => {
      destroyed = true;
      stopPositionPolling();
      playerRef.current?.disconnect();
      playerRef.current = null;
    };
  }, [resetNonce, startPositionPolling, stopPositionPolling]);

  // ---- Playback actions ----
  const play = useCallback(
    async (tracks: SpotifyTrack[], index: number) => {
      if (!deviceId) {
        setError("device_id absent : le lecteur Spotify n'est pas connecte. Utilise Reinitialiser le lecteur Spotify.");
        setConnectionState("error");
        return;
      }
      setQueue(tracks);
      setQueueIndex(index);
      const track = tracks[index];
      if (!track) return;
      try {
        debugPlayer(`play request sent: ${track.uri}`);
        await playTrack(deviceId, track.uri);
        setError(null);
        setConnectionState("connected");
      } catch (e) {
        setError((e as Error).message);
        setConnectionState("error");
      }
    },
    [deviceId],
  );

  const activatePlayer = useCallback(async () => {
    const player = playerRef.current;
    if (!player) {
      setError("Lecteur Spotify non créé. Réinitialise le lecteur puis réessaie.");
      setConnectionState("error");
      return;
    }

    try {
      debugPlayer("activateElement called");
      await player.activateElement();
      setElementActivated(true);

      if (deviceId) {
        await transferPlayback(deviceId, true);
        debugPlayer("device transferred");
        setDeviceTransferred(true);
      }

      setError(null);
      setConnectionState(deviceId ? "connected" : "not-connected");
    } catch (err) {
      setError(err instanceof Error ? `Activation du lecteur impossible : ${err.message}` : "Activation du lecteur impossible.");
      setConnectionState("error");
    }
  }, [deviceId]);

  const togglePlayFn = useCallback(async () => {
    playerRef.current?.togglePlay();
  }, []);

  const seekTo = useCallback(async (ms: number) => {
    playerRef.current?.seek(ms);
    setPositionMs(ms);
  }, []);

  const next = useCallback(async () => {
    const q = queueRef.current;
    const idx = queueIndexRef.current;
    if (idx < q.length - 1) {
      const newIdx = idx + 1;
      setQueueIndex(newIdx);
      if (deviceId && q[newIdx]) {
        try {
          await playTrack(deviceId, q[newIdx].uri);
          setError(null);
          setConnectionState("connected");
        } catch (e) {
          setError((e as Error).message);
          setConnectionState("error");
        }
      }
    }
  }, [deviceId]);

  const previous = useCallback(async () => {
    const q = queueRef.current;
    const idx = queueIndexRef.current;
    if (idx > 0) {
      const newIdx = idx - 1;
      setQueueIndex(newIdx);
      if (deviceId && q[newIdx]) {
        try {
          await playTrack(deviceId, q[newIdx].uri);
          setError(null);
          setConnectionState("connected");
        } catch (e) {
          setError((e as Error).message);
          setConnectionState("error");
        }
      }
    }
  }, [deviceId]);

  const resetPlayer = useCallback(() => {
    stopPositionPolling();
    playerRef.current?.disconnect();
    playerRef.current = null;
    setReady(false);
    setPlayerCreated(false);
    setDeviceTransferred(false);
    setElementActivated(false);
    setDeviceId(null);
    setCurrentTrackUri(null);
    setPaused(true);
    setPositionMs(0);
    setDurationMs(0);
    setError(null);
    setConnectionState(sdkScriptLoaded ? "sdk-loaded" : "sdk-loading");
    setResetNonce((value) => value + 1);
  }, [stopPositionPolling]);

  return (
    <PlayerContext.Provider
      value={{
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
        play,
        togglePlay: togglePlayFn,
        seekTo,
        next,
        previous,
        activatePlayer,
        resetPlayer,
      }}
    >
      {children}
    </PlayerContext.Provider>
  );
}

export function usePlayer(): PlayerState {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer must be used within PlayerProvider");
  return ctx;
}
