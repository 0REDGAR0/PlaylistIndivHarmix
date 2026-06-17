import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { SpotifyTrack } from "../spotify/api";
import type { TrackChain } from "../services/exportPlanning";

interface Props {
  track: SpotifyTrack;
  isPlaying: boolean;
  compact?: boolean;
  isSelected?: boolean;
  isFetchingHarmonic?: boolean;
  onToggleSelect?: (trackId: string) => void;
  onEditHarmonic?: (track: SpotifyTrack) => void;
  onFetchHarmonic?: (track: SpotifyTrack) => void;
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

function formatStatus(track: SpotifyTrack): string {
  return track.harmonicStatus ?? "missing";
}

export function DraggableTrackItem({
  track,
  isPlaying,
  compact,
  isSelected,
  isFetchingHarmonic,
  onToggleSelect,
  onEditHarmonic,
  onFetchHarmonic,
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
  const chainLabel = chain ? `Chaîne ${(chainIndex ?? 0) + 1}/${chainSize ?? chain.trackIds.length}` : null;
  const harmonicLabel = `${formatBpm(track)} · ${formatCamelot(track)} · ${formatStatus(track)}`;

  const selectButton = onToggleSelect ? (
    <button
      className="track-action track-action--select"
      onClick={(event) => {
        event.stopPropagation();
        onToggleSelect(track.id);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      title="Sélectionner"
    >
      {isSelected ? "✓" : "+"}
    </button>
  ) : null;

  const fetchButton = onFetchHarmonic ? (
    <button
      className="track-action"
      onClick={(event) => {
        event.stopPropagation();
        onFetchHarmonic(track);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      disabled={isFetchingHarmonic}
      title="Récupérer BPM/gamme"
    >
      {isFetchingHarmonic ? "..." : "Récupérer"}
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
      title="Éditer BPM/gamme"
    >
      Éditer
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
          title="Retirer de la chaîne"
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
          title="Supprimer la chaîne"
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
      title="Ajouter à une chaîne"
    >
      <option value="">Ajouter</option>
      {availableChains.map((availableChain, index) => (
        <option key={availableChain.id} value={availableChain.id}>
          {availableChain.name || `Chaîne ${index + 1}`}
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
        <span className="sort-track-compact__grip">⠿</span>
        {selectButton}
        <span className="sort-track-compact__name">{track.name}</span>
        <span className="track-harmonic track-harmonic--compact">{harmonicLabel}</span>
        {chainLabel && <span className="track-chain-badge">{chainLabel}</span>}
        <span className="sort-track-compact__artist">
          {track.artists.map((a) => a.name).join(", ")}
        </span>
        {addToChainSelect}
        {fetchButton}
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
      <span className="sort-track__grip">⠿</span>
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
      {fetchButton}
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
