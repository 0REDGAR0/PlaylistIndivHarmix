import { useState } from "react";
import type { SpotifyTrack } from "../spotify/api";
import { useGenre } from "../store/GenreContext";
import { musicalKeyToCamelot } from "../services/harmonicData";

interface Props {
  track: SpotifyTrack;
  onClose: () => void;
}

export function HarmonicEditModal({ track, onClose }: Props) {
  const { updateTrackHarmonicData } = useGenre();
  const [bpm, setBpm] = useState(track.bpm?.toString() ?? "");
  const [musicalKey, setMusicalKey] = useState(track.musicalKey ?? "");
  const [camelotKey, setCamelotKey] = useState(track.camelotKey ?? "");

  function handleSave() {
    const parsedBpm = Number.parseFloat(bpm.replace(",", "."));
    const cleanMusicalKey = musicalKey.trim();
    const cleanCamelotKey = camelotKey.trim().toUpperCase();
    updateTrackHarmonicData(track.id, {
      bpm: Number.isFinite(parsedBpm) && parsedBpm > 0 ? parsedBpm : undefined,
      musicalKey: cleanMusicalKey || undefined,
      camelotKey: cleanCamelotKey || (cleanMusicalKey ? musicalKeyToCamelot(cleanMusicalKey) : undefined),
      harmonicSource: "manual",
      harmonicConfidence: 1,
      harmonicStatus: "manual",
    });
    onClose();
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="harmonic-edit-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="harmonic-edit-title" className="modal__title">
          Éditer BPM/gamme
        </h2>
        <p className="modal__hint">{track.name}</p>

        <label className="modal__field">
          <span className="modal__label">BPM</span>
          <input
            className="modal__input"
            value={bpm}
            onChange={(event) => setBpm(event.target.value)}
            inputMode="decimal"
            placeholder="128"
          />
        </label>

        <label className="modal__field">
          <span className="modal__label">Gamme</span>
          <input
            className="modal__input"
            value={musicalKey}
            onChange={(event) => setMusicalKey(event.target.value)}
            placeholder="Am, F#m..."
          />
        </label>

        <label className="modal__field">
          <span className="modal__label">Camelot</span>
          <input
            className="modal__input"
            value={camelotKey}
            onChange={(event) => setCamelotKey(event.target.value)}
            placeholder="8A, 9B..."
          />
        </label>

        <div className="modal__actions">
          <button className="btn-modal-cancel" onClick={onClose}>
            Annuler
          </button>
          <button className="btn-modal-confirm" onClick={handleSave}>
            Enregistrer
          </button>
        </div>
      </div>
    </div>
  );
}
