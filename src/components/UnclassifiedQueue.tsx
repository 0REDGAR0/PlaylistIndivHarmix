import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useDroppable } from "@dnd-kit/core";
import { useGenre } from "../store/GenreContext";
import { usePlayer } from "../store/PlayerContext";
import { DraggableTrackItem } from "./DraggableTrackItem";
import { HarmonicEditModal } from "./HarmonicEditModal";
import type { SpotifyTrack } from "../spotify/api";
import { useState } from "react";
import { searchHarmonicData } from "../services/harmonicData";

interface Props {
  onSendToFolder: (trackId: string, folderId: string) => void;
}

export function UnclassifiedQueue({ onSendToFolder }: Props) {
  const {
    unclassified,
    getTrack,
    folders,
    chains,
    createChain,
    addTrackToChain,
    removeTrackFromChain,
    deleteChain,
    getChainForTrack,
    updateTrackHarmonicData,
  } = useGenre();
  const { play, currentTrackUri, elementActivated } = usePlayer();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingTrack, setEditingTrack] = useState<SpotifyTrack | null>(null);
  const [fetchingTrackId, setFetchingTrackId] = useState<string | null>(null);

  const { setNodeRef } = useDroppable({ id: "unclassified" });

  // Resolve tracks
  const tracks: SpotifyTrack[] = [];
  for (const id of unclassified) {
    const t = getTrack(id);
    if (t) tracks.push(t);
  }

  // Current track in the unclassified list
  const currentIdx = tracks.findIndex((t) => t.uri === currentTrackUri);
  const currentTrack = currentIdx >= 0 ? tracks[currentIdx] : tracks[0];
  const currentCover = currentTrack?.album.images[0]?.url;

  function handleAutoPlay() {
    if (!elementActivated) return;
    if (tracks.length === 0) return;
    play(tracks, 0);
  }

  function handlePlayTrack(index: number) {
    play(tracks, index);
  }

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
    <div className="unclassified">
      <div className="unclassified__header">
        <h3 className="unclassified__title">
          Non classés
          <span className="unclassified__count">{tracks.length}</span>
        </h3>
        <button
          className="btn-auto-play"
          onClick={handleAutoPlay}
          disabled={!elementActivated || tracks.length === 0}
          title={elementActivated ? "Lancer la file non classée" : "Clique d'abord sur Activer le lecteur Spotify"}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
            <path d="M4 2.5v11a.5.5 0 00.77.42l8.5-5.5a.5.5 0 000-.84l-8.5-5.5A.5.5 0 004 2.5z" />
          </svg>
          {elementActivated ? "Lecture auto" : "Activer lecteur d'abord"}
        </button>
      </div>

      <div className="chain-toolbar">
        <span>{selectedIds.length} sélectionné{selectedIds.length !== 1 ? "s" : ""}</span>
        <button className="btn-auto-play" onClick={handleCreateChain} disabled={selectedIds.length < 2}>
          Créer une chaîne
        </button>
      </div>

      {/* Current track hero */}
      {currentTrack && (
        <div className="unclassified__hero">
          <div
            className="unclassified__hero-top"
            onClick={() => {
              const idx = tracks.findIndex((t) => t.id === currentTrack.id);
              if (idx >= 0) handlePlayTrack(idx);
            }}
          >
            {currentCover ? (
              <img className="unclassified__hero-cover" src={currentCover} alt="" />
            ) : (
              <div className="unclassified__hero-cover-placeholder" />
            )}
            <div className="unclassified__hero-info">
              <span className="unclassified__hero-name">{currentTrack.name}</span>
              <span className="unclassified__hero-artist">
                {currentTrack.artists.map((a) => a.name).join(", ")}
              </span>
              <span className="unclassified__hero-bpm">
                {typeof currentTrack.bpm === "number" ? `${Math.round(currentTrack.bpm)} BPM` : "BPM —"} · {currentTrack.camelotKey || currentTrack.musicalKey || "Gamme —"}
              </span>
            </div>
          </div>
          {/* Send-to buttons for the hero track */}
          {folders.length > 0 && (
            <div className="unclassified__hero-actions">
              {folders.map((f) => (
                <button
                  key={f.id}
                  className="btn-send-to"
                  style={{ borderColor: f.color, color: f.color }}
                  onClick={() => onSendToFolder(currentTrack.id, f.id)}
                  title={`Envoyer dans ${f.name}`}
                >
                  {f.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Scrollable track list */}
      <div ref={setNodeRef} className="unclassified__list">
        <SortableContext items={unclassified} strategy={verticalListSortingStrategy}>
          {tracks.map((track, i) => (
            <div key={track.id} className="unclassified__item-wrapper">
              <div className="unclassified__item-row" onClick={() => handlePlayTrack(i)}>
                <DraggableTrackItem
                  track={track}
                  isPlaying={track.uri === currentTrackUri}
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
              </div>
              {/* Inline send-to buttons */}
              {folders.length > 0 && (
                <div className="unclassified__send-btns">
                  {folders.map((f) => (
                    <button
                      key={f.id}
                      className="btn-send-to-sm"
                      style={{ background: f.color }}
                      onClick={() => onSendToFolder(track.id, f.id)}
                      title={f.name}
                    >
                      {f.name.length > 2 ? f.name.substring(0, 2) : f.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </SortableContext>
        {tracks.length === 0 && (
          <p className="unclassified__empty">Tous les morceaux ont été classés !</p>
        )}
      </div>

      {editingTrack && (
        <HarmonicEditModal track={editingTrack} onClose={() => setEditingTrack(null)} />
      )}
    </div>
  );
}
