import { useMemo, useState } from "react";
import { addTracksToPlaylist, createPlaylist, type CreatedSpotifyPlaylist } from "../spotify/api";
import { useGenre } from "../store/GenreContext";

interface Props {
  playlistName: string;
  userId: string;
  onClose: () => void;
}

function isSpotifyTrackUri(uri: string): boolean {
  return uri.startsWith("spotify:track:");
}

export function ExportPlaylistModal({ playlistName, userId, onClose }: Props) {
  const { unclassified, getExportTracks } = useGenre();
  const [name, setName] = useState(`${playlistName} — PlaylistIndivHarmix`);
  const [visibility, setVisibility] = useState<"private" | "public">("private");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdPlaylist, setCreatedPlaylist] = useState<CreatedSpotifyPlaylist | null>(null);
  const [skippedCount, setSkippedCount] = useState(0);

  const trimmedName = name.trim();
  const unclassifiedCount = unclassified.length;
  const canSubmit = trimmedName.length > 0 && !loading && !createdPlaylist;

  const authNotice = useMemo(
    () => "Si tu étais déjà connecté avant l'ajout de l'export, déconnecte-toi puis reconnecte-toi pour autoriser les nouveaux droits Spotify.",
    [],
  );

  async function handleCreate() {
    if (!canSubmit) return;

    setLoading(true);
    setError(null);
    setCreatedPlaylist(null);
    setSkippedCount(0);

    try {
      const exportTracks = getExportTracks();
      const validUris = exportTracks
        .map((track) => track.uri)
        .filter(isSpotifyTrackUri);
      setSkippedCount(exportTracks.length - validUris.length);

      const playlist = await createPlaylist(userId, trimmedName, visibility === "public");
      if (validUris.length > 0) {
        await addTracksToPlaylist(playlist.id, validUris);
      }
      setCreatedPlaylist(playlist);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export impossible.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!loading) onClose();
      }}
    >
      <div
        className="modal modal--export"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-playlist-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="export-playlist-title" className="modal__title">
          Exporter la playlist triée
        </h2>

        <label className="modal__field">
          <span className="modal__label">Nom de la nouvelle playlist</span>
          <input
            className="modal__input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={loading || !!createdPlaylist}
          />
        </label>

        <label className="modal__field">
          <span className="modal__label">Visibilité</span>
          <select
            className="modal__select"
            value={visibility}
            onChange={(event) => setVisibility(event.target.value as "private" | "public")}
            disabled={loading || !!createdPlaylist}
          >
            <option value="private">Playlist privée</option>
            <option value="public">Playlist publique</option>
          </select>
        </label>

        <p className="modal__notice">La playlist originale ne sera pas modifiée.</p>
        {unclassifiedCount > 0 && (
          <p className="modal__warning">
            {unclassifiedCount} morceau{unclassifiedCount !== 1 ? "x" : ""} non classé
            {unclassifiedCount !== 1 ? "s seront ajoutés" : " sera ajouté"} à la fin.
          </p>
        )}
        <p className="modal__hint">{authNotice}</p>

        {error && <p className="modal__error">{error}</p>}

        {createdPlaylist && (
          <div className="modal__success">
            <p>
              Playlist créée avec succès
              {skippedCount > 0
                ? ` (${skippedCount} morceau${skippedCount !== 1 ? "x" : ""} ignoré${skippedCount !== 1 ? "s" : ""} sans URI exploitable).`
                : "."}
            </p>
            <a
              className="modal__link"
              href={createdPlaylist.external_urls.spotify}
              target="_blank"
              rel="noreferrer"
            >
              Ouvrir dans Spotify
            </a>
          </div>
        )}

        <div className="modal__actions">
          <button className="btn-modal-cancel" onClick={onClose} disabled={loading}>
            {createdPlaylist ? "Fermer" : "Annuler"}
          </button>
          {!createdPlaylist && (
            <button className="btn-modal-confirm" onClick={handleCreate} disabled={!canSubmit}>
              {loading ? "Création..." : "Créer la playlist"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
