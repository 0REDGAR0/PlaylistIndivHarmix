import { useCallback, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { useGenre } from "../store/GenreContext";
import { usePlayer } from "../store/PlayerContext";
import { UnclassifiedQueue } from "./UnclassifiedQueue";
import { FolderPanel } from "./FolderPanel";
import { ExportPlaylistModal } from "./ExportPlaylistModal";
import { searchHarmonicData } from "../services/harmonicData";
import type { SpotifyTrack } from "../spotify/api";

interface Props {
  onBack: () => void;
  playlistName: string;
  userId: string;
}

export function SortView({ onBack, playlistName, userId }: Props) {
  const {
    trackMap,
    unclassified,
    folders,
    getTrack,
    updateTrackHarmonicData,
    moveTrackToFolder,
    moveTrackToUnclassified,
    reorderInFolder,
    reorderUnclassified,
    getHarmonicMissingCount,
    prepareHarmonicOrder,
  } = useGenre();
  const { play, ready, currentTrackUri } = usePlayer();

  const [activeTrack, setActiveTrack] = useState<SpotifyTrack | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [harmonicWarning, setHarmonicWarning] = useState<string | null>(null);
  const [harmonicPlan, setHarmonicPlan] = useState<{ complete: number; missing: number; total: number } | null>(null);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number; active: boolean; message: string | null }>({
    done: 0,
    total: 0,
    active: false,
    message: null,
  });
  const cancelBulkRef = useRef(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  function findContainer(trackId: string): string | null {
    if (unclassified.includes(trackId)) return "unclassified";
    for (const f of folders) {
      if (f.trackIds.includes(trackId)) return `folder:${f.id}`;
    }
    return null;
  }

  function handleDragStart(event: DragStartEvent) {
    const id = event.active.id as string;
    const track = getTrack(id);
    if (track) setActiveTrack(track);
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveTrack(null);
    const { active, over } = event;
    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;
    const fromContainer = findContainer(activeId);

    let toContainer: string | null = null;
    if (overId === "unclassified" || unclassified.includes(overId)) {
      toContainer = "unclassified";
    } else if (overId.startsWith("folder:")) {
      toContainer = overId;
    } else {
      for (const f of folders) {
        if (f.trackIds.includes(overId)) {
          toContainer = `folder:${f.id}`;
          break;
        }
      }
    }

    if (!toContainer || !fromContainer) return;

    if (fromContainer === toContainer) {
      if (fromContainer === "unclassified") {
        if (unclassified.includes(activeId) && unclassified.includes(overId) && activeId !== overId) {
          reorderUnclassified(activeId, overId);
        }
      } else {
        const folderId = fromContainer.replace("folder:", "");
        const folder = folders.find((f) => f.id === folderId);
        if (folder?.trackIds.includes(activeId) && folder.trackIds.includes(overId) && activeId !== overId) {
          reorderInFolder(folderId, activeId, overId);
        }
      }
      return;
    }

    if (toContainer === "unclassified") {
      moveTrackToUnclassified(activeId);
    } else {
      moveTrackToFolder(activeId, toContainer.replace("folder:", ""));
    }
  }

  const handleSendToFolder = useCallback(
    (trackId: string, folderId: string) => {
      moveTrackToFolder(trackId, folderId);

      if (ready) {
        const track = getTrack(trackId);
        if (track && track.uri === currentTrackUri) {
          const remaining = unclassified
            .filter((id) => id !== trackId)
            .map((id) => getTrack(id))
            .filter((t): t is SpotifyTrack => t !== undefined);
          if (remaining.length > 0) play(remaining, 0);
        }
      }
    },
    [currentTrackUri, getTrack, moveTrackToFolder, play, ready, unclassified],
  );

  const allSortedTracks = useCallback((): SpotifyTrack[] => {
    const ids = [...folders.flatMap((folder) => folder.trackIds), ...unclassified];
    return ids
      .map((id) => trackMap.get(id))
      .filter((track): track is SpotifyTrack => track !== undefined);
  }, [folders, trackMap, unclassified]);

  function hasCompleteHarmonicData(track: SpotifyTrack): boolean {
    return typeof track.bpm === "number" && !!track.camelotKey;
  }

  function delay(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  async function handleFetchMissingHarmonicData() {
    const missingTracks = allSortedTracks().filter((track) => !hasCompleteHarmonicData(track));
    cancelBulkRef.current = false;
    setBulkProgress({ done: 0, total: missingTracks.length, active: true, message: null });

    for (let i = 0; i < missingTracks.length; i += 1) {
      if (cancelBulkRef.current) {
        setBulkProgress((prev) => ({ ...prev, active: false, message: "Récupération annulée." }));
        return;
      }

      const track = missingTracks[i];
      const result = await searchHarmonicData(track);
      updateTrackHarmonicData(track.id, {
        bpm: result.bpm,
        musicalKey: result.musicalKey,
        camelotKey: result.camelotKey,
        harmonicSource: result.source,
        harmonicConfidence: result.confidence,
        harmonicStatus: result.status,
      });
      setBulkProgress({ done: i + 1, total: missingTracks.length, active: true, message: result.message ?? null });
      await delay(250);
    }

    setBulkProgress((prev) => ({ ...prev, active: false, message: prev.message ?? "Récupération terminée." }));
  }

  function handleCancelBulkFetch() {
    cancelBulkRef.current = true;
  }

  function handlePrepareHarmonicOrder() {
    const missingCount = getHarmonicMissingCount();
    const total = allSortedTracks().length;
    const complete = Math.max(0, total - missingCount);
    setHarmonicPlan({ complete, missing: missingCount, total });
    setHarmonicWarning(
      missingCount > 0
        ? `Ordre harmonique incomplet : ${missingCount} morceaux n'ont pas encore de BPM/gamme.`
        : null,
    );
  }

  function handleApplyHarmonicOrder() {
    prepareHarmonicOrder();
    setHarmonicPlan(null);
  }

  return (
    <div className="sort-view">
      <div className="sort-view__top-bar">
        <button className="btn-back" onClick={onBack}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
            <path d="M12.5 15L7.5 10L12.5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          {playlistName}
        </button>
        <div className="sort-view__actions">
          <button className="btn-new-folder" onClick={handleFetchMissingHarmonicData} disabled={bulkProgress.active}>
            Récupérer BPM/gamme manquants
          </button>
          <button className="btn-new-folder" onClick={handlePrepareHarmonicOrder}>
            Préparer l'ordre harmonique
          </button>
          <button className="btn-export" onClick={() => setShowExportModal(true)}>
            Exporter la playlist triée
          </button>
        </div>
      </div>

      {harmonicWarning && <p className="status-msg warning">{harmonicWarning}</p>}
      {bulkProgress.total > 0 && (
        <div className="harmonic-panel">
          <span>Récupération BPM/gamme : {bulkProgress.done}/{bulkProgress.total}</span>
          {bulkProgress.message && <span>{bulkProgress.message}</span>}
          {bulkProgress.active && (
            <button className="track-action" onClick={handleCancelBulkFetch}>
              Annuler
            </button>
          )}
        </div>
      )}
      {harmonicPlan && (
        <div className="harmonic-panel">
          <span>
            {harmonicPlan.complete} morceaux avec données complètes, {harmonicPlan.missing} sans BPM/gamme.
          </span>
          {harmonicPlan.missing > Math.max(3, Math.floor(harmonicPlan.total * 0.35)) && (
            <span>Beaucoup de données manquent : l'ordre sera partiel.</span>
          )}
          <button className="btn-modal-confirm" onClick={handleApplyHarmonicOrder}>
            Appliquer l'ordre harmonique
          </button>
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="sort-view__columns">
          <UnclassifiedQueue onSendToFolder={handleSendToFolder} />
          <FolderPanel />
        </div>

        <DragOverlay>
          {activeTrack && (
            <div className="sort-track sort-track--overlay">
              <span className="sort-track__grip">⠿</span>
              <div className="sort-track__text">
                <span className="sort-track__name">{activeTrack.name}</span>
                <span className="sort-track__artist">
                  {activeTrack.artists.map((a) => a.name).join(", ")}
                </span>
              </div>
            </div>
          )}
        </DragOverlay>
      </DndContext>

      {showExportModal && (
        <ExportPlaylistModal
          playlistName={playlistName}
          userId={userId}
          onClose={() => setShowExportModal(false)}
        />
      )}
    </div>
  );
}
