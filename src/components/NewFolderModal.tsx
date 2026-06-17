import { useState } from "react";
import { FOLDER_COLORS, type FolderColor } from "../store/GenreContext";

interface Props {
  onConfirm: (name: string, color: FolderColor) => void;
  onCancel: () => void;
}

export function NewFolderModal({ onConfirm, onCancel }: Props) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<FolderColor>(FOLDER_COLORS[0]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onConfirm(trimmed, color);
  }

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal__title">Nouveau dossier</h3>
        <form onSubmit={handleSubmit}>
          <input
            className="modal__input"
            type="text"
            placeholder="Nom du genre…"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            maxLength={40}
          />
          <div className="modal__colors">
            {FOLDER_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`modal__color-btn${c === color ? " modal__color-btn--active" : ""}`}
                style={{ background: c }}
                onClick={() => setColor(c)}
                aria-label={`Couleur ${c}`}
              />
            ))}
          </div>
          <div className="modal__actions">
            <button type="button" className="btn-modal-cancel" onClick={onCancel}>
              Annuler
            </button>
            <button type="submit" className="btn-modal-confirm" disabled={!name.trim()}>
              Créer
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
