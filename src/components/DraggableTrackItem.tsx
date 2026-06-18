import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { SpotifyTrack } from "../spotify/api";
import type { TrackChain } from "../services/exportPlanning";
import type { SeratoLink } from "../store/GenreContext";

interface Props {
  track: SpotifyTrack;
  isPlaying: boolean;
  compact?: boolean;
  isSelected?: boolean;
  seratoLink?: SeratoLink;
  onToggleSelect?: (trackId: string) => void;
  onEditHarmonic?: (track: SpotifyTrack) => void;
  onLinkSerato?: (track: SpotifyTrack) => void;
  chain?: TrackChain;
  chainIndex?: number;
  chainSize?: number;
  availableChains?: TrackChain[];
  onAddToChain?: (trackId: string, chainId: string) => void;
  onRemoveFromChain?: (trackId: string) => void;
  onDeleteChain?: (chainId: string) => void;
}

function formatBpm(track: SpotifyTrack): string {
  return typeof track.bpm === "number" ? `${Math.round(track.bpm)} BPM` : "BPM --";
}

function formatCamelot(track: SpotifyTrack): string {
  return track.camelotKey ? `Camelot ${track.camelotKey}` : "Camelot --";
}

function hasCompleteHarmonicData(track: SpotifyTrack): boolean {
  return typeof track.bpm === "number" && Boolean(track.camelotKey);
}

function formatStatus(track: SpotifyTrack, seratoLink?: SeratoLink): string {
  if (track.harmonicSource === "serato_tidal" && hasCompleteHarmonicData(track)) {
    switch (seratoLink?.validationStatus) {
      case "linked_verified":
        return "Serato verifie ISRC";
      case "linked_manual":
        return "Serato manuel";
      case "linked_unverified":
      default:
        return "Serato non verifie";
    }
  }

  if (track.harmonicSource === "getsongbpm" && !hasCompleteHarmonicData(track)) {
    return "non lie";
  }

  switch (track.harmonicStatus ?? "serato_unlinked") {
    case "found":
      return "trouve";
    case "manual":
      return "manuel";
    case "serato_available":
      return "Serato disponible";
    case "error":
      return "erreur locale";
    case "serato_unlinked":
    case "missing":
    case "not_found":
    case "not_configured":
    default:
      return "non lie";
  }
}

export function DraggableTrackItem({
  track,
  isPlaying,
  compact,
  isSelected,
  seratoLink,
  onToggleSelect,
  onEditHarmonic,
  onLinkSerato,
  chain,
  chainIndex,
  chainSize,
  availableChains = [],
  onAddToChain,
  onRemoveFromChain,
  onDeleteChain,
}: Props) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: track.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  const thumb = track.album.images[track.album.images.length - 1]?.url;
  const chainLabel = chain ? `Chaine ${(chainIndex ?? 0) + 1}/${chainSize ?? chain.trackIds.length}` : null;
  const harmonicLabel = `${formatBpm(track)} - ${formatCamelot(track)} - ${formatStatus(track, seratoLink)}`;

  const selectButton = onToggleSelect ? (
    <button
      className="track-action track-action--select"
      onClick={(event) => {
        event.stopPropagation();
        onToggleSelect(track.id);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      title="Selectionner"
    >
      {isSelected ? "✓" : "+"}
    </button>
  ) : null;

  const seratoLinkButton = onLinkSerato && !hasCompleteHarmonicData(track) ? (
    <button
      className="track-action"
      onClick={(event) => {
        event.stopPropagation();
        onLinkSerato(track);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      title="Associer un ID TIDAL analyse par Serato"
    >
      Lier Serato
    </button>
  ) : null;

  const editButton = (
    <button
      className="track-action"
      onClick={(event) => {
        event.stopPropagation();
        onEditHarmonic?.(track);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      title="Editer BPM/gamme"
    >
      Editer
    </button>
  );

  const chainActions = chain ? (
    <>
      {onRemoveFromChain && (
        <button
          className="track-action"
          onClick={(event) => {
            event.stopPropagation();
            onRemoveFromChain(track.id);
          }}
          onPointerDown={(event) => event.stopPropagation()}
          title="Retirer de la chaine"
        >
          Retirer
        </button>
      )}
      {chainIndex === 0 && onDeleteChain && (
        <button
          className="track-action"
          onClick={(event) => {
            event.stopPropagation();
            onDeleteChain(chain.id);
          }}
          onPointerDown={(event) => event.stopPropagation()}
          title="Supprimer la chaine"
        >
          Suppr.
        </button>
      )}
    </>
  ) : null;

  const addToChainSelect = !chain && availableChains.length > 0 && onAddToChain ? (
    <select
      className="track-chain-select"
      defaultValue=""
      onChange={(event) => {
        const chainId = event.target.value;
        event.currentTarget.value = "";
        if (chainId) onAddToChain(track.id, chainId);
      }}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      title="Ajouter a une chaine"
    >
      <option value="">Ajouter</option>
      {availableChains.map((availableChain, index) => (
        <option key={availableChain.id} value={availableChain.id}>
          {availableChain.name || `Chaine ${index + 1}`}
        </option>
      ))}
    </select>
  ) : null;

  if (compact) {
    return (
      <div
        ref={setNodeRef}
        style={style}
        className={`sort-track-compact${isPlaying ? " sort-track-compact--active" : ""}${chain ? " sort-track-compact--chain" : ""}${isSelected ? " sort-track-compact--selected" : ""}`}
        {...attributes}
        {...listeners}
      >
        <span className="sort-track-compact__grip">+</span>
        {selectButton}
        <span className="sort-track-compact__name">{track.name}</span>
        <span className="track-harmonic track-harmonic--compact">{harmonicLabel}</span>
        {chainLabel && <span className="track-chain-badge">{chainLabel}</span>}
        <span className="sort-track-compact__artist">
          {track.artists.map((a) => a.name).join(", ")}
        </span>
        {addToChainSelect}
        {seratoLinkButton}
        {editButton}
        {chainActions}
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`sort-track${isPlaying ? " sort-track--active" : ""}${chain ? " sort-track--chain" : ""}${isSelected ? " sort-track--selected" : ""}`}
      {...attributes}
      {...listeners}
    >
      <span className="sort-track__grip">+</span>
      {selectButton}
      {thumb ? (
        <img className="sort-track__thumb" src={thumb} alt="" loading="lazy" />
      ) : (
        <div className="sort-track__thumb-placeholder" />
      )}
      <div className="sort-track__text">
        <span className="sort-track__name">{track.name}</span>
        <span className="sort-track__artist">
          {track.artists.map((a) => a.name).join(", ")}
        </span>
        <span className="track-harmonic">{harmonicLabel}</span>
      </div>
      {chainLabel && <span className="track-chain-badge">{chainLabel}</span>}
      {addToChainSelect}
      {seratoLinkButton}
      {editButton}
      {chainActions}
      {isPlaying && (
        <span className="track-row__playing-icon">
          <span /><span /><span />
        </span>
      )}
    </div>
  );
}
