import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { SpotifyTrack } from "../spotify/api";

interface TrackState {
  tracks: SpotifyTrack[];
  playlistId: string | null;
  playlistName: string | null;
  setPlaylist: (id: string, name: string, tracks: SpotifyTrack[]) => void;
  clear: () => void;
}

const TrackContext = createContext<TrackState | null>(null);

export function TrackProvider({ children }: { children: ReactNode }) {
  const [tracks, setTracks] = useState<SpotifyTrack[]>([]);
  const [playlistId, setPlaylistId] = useState<string | null>(null);
  const [playlistName, setPlaylistName] = useState<string | null>(null);

  const setPlaylist = useCallback((id: string, name: string, newTracks: SpotifyTrack[]) => {
    setPlaylistId(id);
    setPlaylistName(name);
    setTracks(newTracks);
  }, []);

  const clear = useCallback(() => {
    setPlaylistId(null);
    setPlaylistName(null);
    setTracks([]);
  }, []);

  const value = useMemo(
    () => ({ tracks, playlistId, playlistName, setPlaylist, clear }),
    [tracks, playlistId, playlistName, setPlaylist, clear],
  );

  return (
    <TrackContext.Provider value={value}>
      {children}
    </TrackContext.Provider>
  );
}

export function useTrackStore(): TrackState {
  const ctx = useContext(TrackContext);
  if (!ctx) throw new Error("useTrackStore must be used within TrackProvider");
  return ctx;
}
