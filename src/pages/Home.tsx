import { useCallback, useEffect, useState } from "react";
import { getAccessToken, isLoggedIn, logout, redirectToSpotifyAuth } from "../spotify/auth";
import { fetchCurrentUser, type SpotifyPlaylist, type SpotifyUser } from "../spotify/api";
import { clearPlaylistGridCache, PlaylistGrid } from "../components/PlaylistGrid";
import { PlaylistDetail } from "../components/PlaylistDetail";
import { SortView } from "../components/SortView";
import { useTrackStore } from "../store/TrackContext";
import { useGenre } from "../store/GenreContext";

type View = "grid" | "detail" | "sort";

export function Home() {
  const [user, setUser] = useState<SpotifyUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>("grid");
  const [selectedPlaylist, setSelectedPlaylist] = useState<SpotifyPlaylist | null>(null);
  const { tracks, clear } = useTrackStore();
  const { initFromTracks, reset: resetGenre } = useGenre();

  useEffect(() => {
    let cancelled = false;

    async function loadUser() {
      if (!isLoggedIn()) {
        setLoading(false);
        return;
      }

      const token = await getAccessToken();
      if (!token || cancelled) {
        setLoading(false);
        return;
      }

      try {
        const data = await fetchCurrentUser();
        if (!cancelled) setUser(data);
      } catch {
        // token invalid — stay logged out
      }
      if (!cancelled) setLoading(false);
    }

    loadUser();
    return () => { cancelled = true; };
  }, []);

  const handleSelectPlaylist = useCallback((playlist: SpotifyPlaylist) => {
    setSelectedPlaylist(playlist);
    setView("detail");
  }, []);

  const handleBackToGrid = useCallback(() => {
    setSelectedPlaylist(null);
    setView("grid");
    clear();
    resetGenre();
  }, [clear, resetGenre]);

  const handleStartSorting = useCallback(() => {
    if (tracks.length > 0) {
      initFromTracks(tracks);
      setView("sort");
    }
  }, [tracks, initFromTracks]);

  const handleBackFromSort = useCallback(() => {
    setView("detail");
  }, []);

  if (loading) {
    return <p className="status-msg">Chargement…</p>;
  }

  // -- Not logged in
  if (!user) {
    return (
      <div className="login-screen">
        <h1 className="login-screen__title">PlaylistIndivHarmix</h1>
        <p className="login-screen__subtitle">Prépare tes enchaînements harmoniques</p>
        <button className="btn-login" onClick={redirectToSpotifyAuth}>
          Se connecter à Spotify
        </button>
      </div>
    );
  }

  // -- Logged in
  return (
    <div className="app-shell">
      <header className="app-header">
        <span className="app-header__brand">PlaylistIndivHarmix</span>
        <div className="app-header__right">
          <span className="app-header__user">{user.display_name ?? user.id}</span>
          <button
            className="btn-logout"
            onClick={() => {
              logout();
              clearPlaylistGridCache();
              setUser(null);
              setSelectedPlaylist(null);
              setView("grid");
              clear();
              resetGenre();
            }}
          >
            Déconnexion
          </button>
        </div>
      </header>

      {view === "grid" && (
        <PlaylistGrid userId={user.id} onSelect={handleSelectPlaylist} />
      )}

      {view === "detail" && selectedPlaylist && (
        <PlaylistDetail
          playlist={selectedPlaylist}
          onBack={handleBackToGrid}
          onStartSorting={handleStartSorting}
        />
      )}

      {view === "sort" && selectedPlaylist && (
        <SortView
          onBack={handleBackFromSort}
          playlistName={selectedPlaylist.name}
          userId={user.id}
        />
      )}
    </div>
  );
}
