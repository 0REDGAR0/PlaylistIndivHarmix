import { useState } from "react";
import type { FormEvent } from "react";
import { fetchSeratoTidalMetadataById } from "../services/harmonicData";
import { useGenre } from "../store/GenreContext";
import type { SpotifyTrack } from "../spotify/api";

interface Props {
  track: SpotifyTrack;
  onClose: () => void;
}

export function SeratoLinkModal({ track, onClose }: Props) {
  const {
    seratoLinks,
    linkTrackToSeratoTidal,
    unlinkTrackFromSeratoTidal,
    applySeratoTidalMetadata,
  } = useGenre();
  const [tidalId, setTidalId] = useState(seratoLinks[track.id]?.tidalId ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleanTidalId = tidalId.trim();
    if (!cleanTidalId) {
      setError("Saisis un ID TIDAL.");
      setSuccess(null);
      return;
    }

    setLoading(true);
    setError(null);
    setSuccess(null);
    try {
      const metadata = await fetchSeratoTidalMetadataById(cleanTidalId);
      if (!metadata) {
        setError("ID TIDAL introuvable dans les analyses Serato.");
        return;
      }

      linkTrackToSeratoTidal(track.id, cleanTidalId, "linked_manual", "manual_entry");
      applySeratoTidalMetadata(track.id, metadata);
      setSuccess("Donnees Serato TIDAL appliquees. Correspondance musicale non verifiee.");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Lecture Serato TIDAL impossible.");
    } finally {
      setLoading(false);
    }
  }

  function handleUnlink() {
    unlinkTrackFromSeratoTidal(track.id);
    setTidalId("");
    setSuccess("Lien Serato TIDAL retire.");
    setError(null);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" onSubmit={handleSubmit} onClick={(event) => event.stopPropagation()}>
        <h3 className="modal__title">Lier Serato TIDAL</h3>
        <p className="modal__hint">
          Les XML Serato sont indexes par ID TIDAL. Cette liaison manuelle reste un depannage et ne prouve pas la correspondance musicale.
        </p>

        <label className="modal__field">
          <span className="modal__label">Morceau Spotify</span>
          <span className="modal__readonly">{track.name}</span>
        </label>

        <label className="modal__field">
          <span className="modal__label">ID TIDAL</span>
          <input
            className="modal__input"
            value={tidalId}
            onChange={(event) => setTidalId(event.target.value)}
            placeholder="Ex. 123456789"
            autoFocus
          />
        </label>

        {error && <p className="modal__error">{error}</p>}
        {success && <p className="modal__success">{success}</p>}

        <div className="modal__actions">
          {seratoLinks[track.id] && (
            <button type="button" className="btn-modal-cancel" onClick={handleUnlink}>
              Delier
            </button>
          )}
          <button type="button" className="btn-modal-cancel" onClick={onClose}>
            Fermer
          </button>
          <button type="submit" className="btn-modal-confirm" disabled={loading}>
            {loading ? "Verification..." : "Appliquer"}
          </button>
        </div>
      </form>
    </div>
  );
}
