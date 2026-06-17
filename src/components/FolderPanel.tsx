import { useState } from "react";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useDroppable } from "@dnd-kit/core";
import { useGenre, type FolderColor, type GenreFolder } from "../store/GenreContext";
import { usePlayer } from "../store/PlayerContext";
import { DraggableTrackItem } from "./DraggableTrackItem";
import { HarmonicEditModal } from "./HarmonicEditModal";
import { NewFolderModal } from "./NewFolderModal";
import type { SpotifyTrack } from "../spotify/api";
import { searchHarmonicData } from "../services/harmonicData";

function FolderDropZone({ folder }: { folder: GenreFolder }) {
  const {
    getTrack,
    deleteFolder,
    chains,
    createChain,
    addTrackToChain,
    removeTrackFromChain,
    deleteChain,
    getChainForTrack,
    updateTrackHarmonicData,
  } = useGenre();
  const { currentTrackUri } = usePlayer();
  const { setNodeRef } = useDroppable({ id: `folder:${folder.id}` });

  const [collapsed, setCollapsed] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingTrack, setEditingTrack] = useState<SpotifyTrack | null>(null);
  const [fetchingTrackId, setFetchingTrackId] = useState<string | null>(null);

  const tracks = folder.trackIds
    .map((id) => getTrack(id))
    .filter((t) => t !== undefined);

  function toggleSelected(trackId: string) {
    setSelectedIds((prev) =>
      prev.includes(trackId) ? prev.filter((id) => id !== trackId) : [...prev, trackId],
    );
  }

  function handleCreateChain() {
    const chainId = createChain(selectedIds, `Chaîne ${chains.length + 1}`);
    if (chainId) setSelectedIds([]);
  }

  function getChainInfo(trackId: string) {
    const chain = getChainForTrack(trackId);
    if (!chain) return { chain: undefined, chainIndex: undefined, chainSize: undefined };
    return {
      chain,
      chainIndex: chain.trackIds.indexOf(trackId),
      chainSize: chain.trackIds.length,
    };
  }

  async function handleFetchHarmonic(track: SpotifyTrack) {
    setFetchingTrackId(track.id);
    const result = await searchHarmonicData(track);
    updateTrackHarmonicData(track.id, {
      bpm: result.bpm,
      musicalKey: result.musicalKey,
      camelotKey: result.camelotKey,
      harmonicSource: result.source,
      harmonicConfidence: result.confidence,
      harmonicStatus: result.status,
    });
    setFetchingTrackId(null);
  }

  return (
    <div className="folder" style={{ "--folder-color": folder.color } as React.CSSProperties}>
      <div className="folder__header">
        <button className="folder__toggle" onClick={() => setCollapsed(!collapsed)}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="currentColor"
            style={{ transform: collapsed ? "rotate(-90deg)" : "rotate(0deg)", transition: "transform 0.15s" }}
          >
            <path d="M3 4.5L7 9.5L11 4.5H3Z" />
          </svg>
        </button>
        <span
          className="folder__color-dot"
          style={{ background: folder.color }}
        />
        <span className="folder__name">{folder.name}</span>
        <span className="folder__count">{tracks.length}</span>
        <button
          className="folder__delete"
          onClick={() => deleteFolder(folder.id)}
          title="Supprimer le dossier"
        >
          <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
            <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" fill="none"/>
          </svg>
        </button>
      </div>

      {!collapsed && (
        <div ref={setNodeRef} className="folder__tracks">
          <div className="chain-toolbar chain-toolbar--folder">
            <span>{selectedIds.length} sélectionné{selectedIds.length !== 1 ? "s" : ""}</span>
            <button className="btn-auto-play" onClick={handleCreateChain} disabled={selectedIds.length < 2}>
              Créer une chaîne
            </button>
          </div>
          <SortableContext items={folder.trackIds} strategy={verticalListSortingStrategy}>
            {tracks.map((track) => (
              <DraggableTrackItem
                key={track.id}
                track={track}
                isPlaying={track.uri === currentTrackUri}
                compact
                isSelected={selectedIds.includes(track.id)}
                onToggleSelect={toggleSelected}
                onEditHarmonic={setEditingTrack}
                onFetchHarmonic={handleFetchHarmonic}
                isFetchingHarmonic={fetchingTrackId === track.id}
                {...getChainInfo(track.id)}
                availableChains={chains}
                onAddToChain={addTrackToChain}
                onRemoveFromChain={removeTrackFromChain}
                onDeleteChain={deleteChain}
              />
            ))}
          </SortableContext>
          {tracks.length === 0 && (
            <p className="folder__empty">Glisse des morceaux ici</p>
          )}
          {editingTrack && (
            <HarmonicEditModal track={editingTrack} onClose={() => setEditingTrack(null)} />
          )}
        </div>
      )}
    </div>
  );
}

export function FolderPanel() {
  const { folders, createFolder } = useGenre();
  const [showModal, setShowModal] = useState(false);

  function handleCreate(name: string, color: FolderColor) {
    createFolder(name, color);
    setShowModal(false);
  }

  return (
    <div className="folder-panel">
      <div className="folder-panel__header">
        <h3 className="folder-panel__title">Dossiers de genre</h3>
        <button className="btn-new-folder" onClick={() => setShowModal(true)}>
          + Nouveau dossier
        </button>
      </div>

      <div className="folder-panel__list">
        {folders.map((f) => (
          <FolderDropZone key={f.id} folder={f} />
        ))}
        {folders.length === 0 && (
          <p className="folder-panel__empty">
            Crée un dossier pour commencer à trier tes morceaux.
          </p>
        )}
      </div>

      {showModal && (
        <NewFolderModal onConfirm={handleCreate} onCancel={() => setShowModal(false)} />
      )}
    </div>
  );
}
