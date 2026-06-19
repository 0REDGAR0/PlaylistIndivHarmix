import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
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
import { useGenre, type SeratoLink, type SeratoLinkValidationStatus } from "../store/GenreContext";
import { usePlayer } from "../store/PlayerContext";
import { UnclassifiedQueue } from "./UnclassifiedQueue";
import { FolderPanel } from "./FolderPanel";
import { ExportPlaylistModal } from "./ExportPlaylistModal";
import {
  fetchSeratoTidalHealth,
  fetchSeratoTidalMetadataById,
  fetchSeratoTidalSummary,
  type SeratoTidalHealth,
  type SeratoTidalSummary,
} from "../services/harmonicData";
import type { SpotifyTrack } from "../spotify/api";

interface Props {
  onBack: () => void;
  playlistName: string;
  userId: string;
}

interface IsrcDiagnostic {
  total: number;
  withIsrc: number;
  withoutIsrc: number;
}

interface CsvMappingRow {
  spotifyTrackId?: string;
  isrc?: string;
  tidalId?: string;
  title?: string;
  artist?: string;
  album?: string;
  durationMs?: string;
  tidalTitle?: string;
  tidalArtist?: string;
  tidalAlbum?: string;
  tidalYear?: string;
  tidalKey?: string;
  tidalIsrc?: string;
  validationSource?: string;
  suggestionReason?: string;
}

interface CsvImportSummary {
  linesRead: number;
  applied: number;
  verifiedIsrc: number;
  unverified: number;
  isrcMismatches: number;
  emptyTidalIds: number;
  missingTidalIds: number;
  missingSpotifyTrackIds: number;
  ambiguousIsrcs: number;
  formatErrors: number;
  duplicates: number;
}

interface SuggestionImportSummary {
  linesRead: number;
  associated: number;
  ignored: number;
  duplicates: number;
  formatErrors: number;
}

interface BulkAcceptSummary {
  accepted: number;
  alreadyLinked: number;
  missingTidalIds: number;
  missingSeratoData: number;
  verifiedIsrc: number;
}

interface SeratoSuggestion {
  id: string;
  spotifyTrackId: string;
  isrc?: string;
  title?: string;
  artist?: string;
  album?: string;
  durationMs?: string;
  tidalId: string;
  tidalTitle?: string;
  tidalArtist?: string;
  tidalAlbum?: string;
  tidalYear?: string;
  tidalKey?: string;
  tidalIsrc?: string;
  validationSource?: string;
  suggestionReason?: string;
  seratoHasHarmonic?: boolean;
  status: "active" | "ignored";
}

type SuggestionConfidence = "strong" | "medium" | "weak";
type SuggestionStatusFilter = "all" | "active" | "ignored";
type SuggestionSortKey =
  | "confidence"
  | "spotifyArtist"
  | "spotifyTitle"
  | "spotifyAlbum"
  | "tidalArtist"
  | "tidalAlbum";
type SuggestionPageSize = 25 | 50 | 100 | "all";
type AcceptedLinkFilter = "all" | "manual" | "unverified" | "verified" | "withHarmonic" | "withoutHarmonic";

interface SuggestionReviewData {
  confidence: SuggestionConfidence;
  sameTitle: boolean;
  sameArtist: boolean;
  sameAlbum: boolean;
}

interface AcceptedSeratoLinkView {
  track: SpotifyTrack;
  link: SeratoLink;
  hasHarmonic: boolean;
}

interface ReplaceSeratoLinkState {
  trackId: string;
  nextTidalId: string;
  loading: boolean;
  error: string | null;
}

interface PersistedSuggestionReviewState {
  suggestionImportSummary: SuggestionImportSummary | null;
  suggestionStatusFilter: SuggestionStatusFilter;
  suggestionFolderFilter: string;
  suggestionSortKey: SuggestionSortKey;
  filterSameArtist: boolean;
  filterSameAlbum: boolean;
  filterCloseTitle: boolean;
  filterHasSeratoKey: boolean;
  hideLinkedSuggestions: boolean;
  suggestionSearchQuery: string;
  suggestionPageSize: SuggestionPageSize;
  suggestionPage: number;
  suggestionManualAcceptedCount: number;
}

const SERATO_SUGGESTIONS_STORAGE_KEY = "playlistindivharmix_serato_suggestions";
const SERATO_SUGGESTIONS_REVIEW_STATE_STORAGE_KEY = "playlistindivharmix_serato_suggestions_review_state";

function csvEscape(value: string | number | undefined): string {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, "\"\"")}"` : text;
}

function downloadCsv(fileName: string, headers: string[], rows: Array<Array<string | number | undefined>>) {
  const content = [
    headers.join(","),
    ...rows.map((row) => row.map(csvEscape).join(",")),
  ].join("\r\n");
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    const next = line[i + 1];
    if (char === "\"" && inQuotes && next === "\"") {
      current += "\"";
      i += 1;
    } else if (char === "\"") {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      values.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  values.push(current.trim());
  return values;
}

function parseMappingCsv(text: string): { rows: CsvMappingRow[]; formatErrors: number } {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) return { rows: [], formatErrors: 0 };

  const headers = parseCsvLine(lines[0]).map((header) => header.trim());
  const allowedHeaders = new Set([
    "spotifyTrackId",
    "isrc",
    "tidalId",
    "title",
    "artist",
    "album",
    "durationMs",
    "tidalTitle",
    "tidalArtist",
    "tidalAlbum",
    "tidalYear",
    "tidalKey",
    "tidalIsrc",
    "validationSource",
    "suggestionReason",
  ]);
  const hasTidalId = headers.includes("tidalId");
  const hasTrackLookup = headers.includes("spotifyTrackId") || headers.includes("isrc");
  let formatErrors = hasTidalId && hasTrackLookup ? 0 : 1;

  const rows = lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    if (values.length > headers.length) formatErrors += 1;
    return headers.reduce<CsvMappingRow>((row, header, index) => {
      if (allowedHeaders.has(header)) {
        row[header as keyof CsvMappingRow] = values[index]?.trim() || undefined;
      }
      return row;
    }, {});
  });

  return { rows, formatErrors };
}

function hasCompleteSeratoData(track: SpotifyTrack): boolean {
  return track.harmonicSource === "serato_tidal" && typeof track.bpm === "number" && Boolean(track.camelotKey);
}

function artistLabel(track: SpotifyTrack): string {
  return track.artists.map((artist) => artist.name).join("; ");
}

function normalizeReviewText(value: string | undefined): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(explicit|clean|radio edit|original mix|remaster(ed)?)\b/g, "")
    .replace(/&/g, " and ")
    .replace(/\b(feat|featuring|ft)\.?\b.*$/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function reviewTokenSet(value: string | undefined): Set<string> {
  return new Set(normalizeReviewText(value).split(/\s+/).filter((token) => token.length > 1));
}

function reviewTokenScore(left: string | undefined, right: string | undefined): number {
  const leftTokens = reviewTokenSet(left);
  const rightTokens = reviewTokenSet(right);
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;

  let matches = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) matches += 1;
  }
  return matches / Math.max(leftTokens.size, rightTokens.size);
}

function sameOrCloseText(left: string | undefined, right: string | undefined, threshold: number): boolean {
  const normalizedLeft = normalizeReviewText(left);
  const normalizedRight = normalizeReviewText(right);
  if (!normalizedLeft || !normalizedRight) return false;
  return normalizedLeft === normalizedRight || reviewTokenScore(left, right) >= threshold;
}

function getSuggestionReviewData(suggestion: SeratoSuggestion, track?: SpotifyTrack): SuggestionReviewData {
  const spotifyTitle = track?.name ?? suggestion.title;
  const spotifyArtist = track ? artistLabel(track) : suggestion.artist;
  const spotifyAlbum = track?.album?.name ?? suggestion.album;
  const sameTitle = sameOrCloseText(spotifyTitle, suggestion.tidalTitle, 0.82);
  const sameArtist = sameOrCloseText(spotifyArtist, suggestion.tidalArtist, 0.5);
  const sameAlbum = sameOrCloseText(spotifyAlbum, suggestion.tidalAlbum, 0.65);

  return {
    confidence: sameTitle && sameArtist ? "strong" : sameArtist && sameAlbum ? "medium" : "weak",
    sameTitle,
    sameArtist,
    sameAlbum,
  };
}

function confidenceRank(confidence: SuggestionConfidence): number {
  if (confidence === "strong") return 0;
  if (confidence === "medium") return 1;
  return 2;
}

function confidenceLabel(confidence: SuggestionConfidence): string {
  if (confidence === "strong") return "Fort";
  if (confidence === "medium") return "Moyen";
  return "Faible";
}

function suggestionMatchesSearch(suggestion: SeratoSuggestion, track: SpotifyTrack | undefined, query: string): boolean {
  const normalizedQuery = normalizeReviewText(query);
  if (!normalizedQuery) return true;

  const haystack = [
    track?.name ?? suggestion.title,
    track ? artistLabel(track) : suggestion.artist,
    track?.album?.name ?? suggestion.album,
    track?.isrc ?? suggestion.isrc,
    suggestion.tidalId,
    suggestion.tidalTitle,
    suggestion.tidalArtist,
    suggestion.tidalAlbum,
    suggestion.tidalYear,
    suggestion.tidalKey,
    suggestion.tidalIsrc,
  ].map(normalizeReviewText).join(" ");

  return haystack.includes(normalizedQuery);
}

function linkStatusLabel(status: SeratoLinkValidationStatus): string {
  switch (status) {
    case "linked_verified":
      return "Serato verifie ISRC";
    case "linked_unverified":
      return "Serato non verifie";
    case "linked_manual":
    default:
      return "Serato manuel";
  }
}

function acceptedLinkMatchesSearch(item: AcceptedSeratoLinkView, query: string): boolean {
  const normalizedQuery = normalizeReviewText(query);
  if (!normalizedQuery) return true;

  const haystack = [
    item.track.name,
    artistLabel(item.track),
    item.track.album?.name,
    item.track.isrc,
    item.link.tidalId,
    item.link.tidalTitle,
    item.link.tidalArtist,
    item.link.tidalAlbum,
    item.link.tidalIsrc,
  ].map(normalizeReviewText).join(" ");

  return haystack.includes(normalizedQuery);
}

function knownTidalDetailsFromSuggestion(suggestion: SeratoSuggestion | undefined): Pick<SeratoLink, "tidalTitle" | "tidalArtist" | "tidalAlbum" | "tidalIsrc"> | undefined {
  if (!suggestion) return undefined;
  return {
    tidalTitle: suggestion.tidalTitle,
    tidalArtist: suggestion.tidalArtist,
    tidalAlbum: suggestion.tidalAlbum,
    tidalIsrc: suggestion.tidalIsrc,
  };
}

function getValidationFromIsrc(track: SpotifyTrack, tidalIsrc: string | undefined): SeratoLinkValidationStatus {
  const spotifyIsrc = (track.isrc ?? "").trim().toUpperCase();
  const cleanTidalIsrc = (tidalIsrc ?? "").trim().toUpperCase();
  return spotifyIsrc && cleanTidalIsrc && spotifyIsrc === cleanTidalIsrc
    ? "linked_verified"
    : "linked_manual";
}

function readStoredSuggestions(): SeratoSuggestion[] {
  try {
    const raw = sessionStorage.getItem(SERATO_SUGGESTIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is SeratoSuggestion =>
      typeof item?.id === "string"
      && typeof item?.spotifyTrackId === "string"
      && typeof item?.tidalId === "string"
      && (item.status === "active" || item.status === "ignored"),
    );
  } catch {
    return [];
  }
}

function readStoredReviewState(): Partial<PersistedSuggestionReviewState> {
  try {
    const raw = sessionStorage.getItem(SERATO_SUGGESTIONS_REVIEW_STATE_STORAGE_KEY);
    return raw ? JSON.parse(raw) as Partial<PersistedSuggestionReviewState> : {};
  } catch {
    return {};
  }
}

function writeStoredSuggestions(suggestions: SeratoSuggestion[]) {
  try {
    sessionStorage.setItem(SERATO_SUGGESTIONS_STORAGE_KEY, JSON.stringify(suggestions));
  } catch {
    // Persistence is only a convenience for the local review UI.
  }
}

function writeStoredReviewState(state: PersistedSuggestionReviewState) {
  try {
    sessionStorage.setItem(SERATO_SUGGESTIONS_REVIEW_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Persistence is only a convenience for the local review UI.
  }
}

function clearStoredSuggestionReview() {
  try {
    sessionStorage.removeItem(SERATO_SUGGESTIONS_STORAGE_KEY);
    sessionStorage.removeItem(SERATO_SUGGESTIONS_REVIEW_STATE_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function SortView({ onBack, playlistName, userId }: Props) {
  const {
    trackMap,
    unclassified,
    folders,
    seratoLinks,
    getTrack,
    moveTrackToFolder,
    moveTrackToUnclassified,
    reorderInFolder,
    reorderUnclassified,
    getHarmonicMissingCount,
    prepareHarmonicOrder,
    linkTrackToSeratoTidal,
    unlinkTrackFromSeratoTidal,
    applySeratoTidalMetadata,
  } = useGenre();
  const { play, ready, currentTrackUri } = usePlayer();

  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const suggestionCsvInputRef = useRef<HTMLInputElement | null>(null);
  const restoredSuggestionsOnLoad = useMemo(readStoredSuggestions, []);
  const restoredReviewState = useMemo(readStoredReviewState, []);
  const [activeTrack, setActiveTrack] = useState<SpotifyTrack | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [harmonicWarning, setHarmonicWarning] = useState<string | null>(null);
  const [harmonicPlan, setHarmonicPlan] = useState<{ complete: number; missing: number; total: number } | null>(null);
  const [seratoHealth, setSeratoHealth] = useState<SeratoTidalHealth | null>(null);
  const [seratoSummary, setSeratoSummary] = useState<SeratoTidalSummary | null>(null);
  const [seratoLoading, setSeratoLoading] = useState(false);
  const [seratoMessage, setSeratoMessage] = useState<string | null>(null);
  const [isrcDiagnostic, setIsrcDiagnostic] = useState<IsrcDiagnostic | null>(null);
  const [csvImportSummary, setCsvImportSummary] = useState<CsvImportSummary | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);
  const [seratoSuggestions, setSeratoSuggestions] = useState<SeratoSuggestion[]>(restoredSuggestionsOnLoad);
  const [suggestionImportSummary, setSuggestionImportSummary] = useState<SuggestionImportSummary | null>(restoredReviewState.suggestionImportSummary ?? null);
  const [suggestionImporting, setSuggestionImporting] = useState(false);
  const [suggestionStatusFilter, setSuggestionStatusFilter] = useState<SuggestionStatusFilter>(restoredReviewState.suggestionStatusFilter ?? "active");
  const [suggestionFolderFilter, setSuggestionFolderFilter] = useState(restoredReviewState.suggestionFolderFilter ?? "all");
  const [suggestionSortKey, setSuggestionSortKey] = useState<SuggestionSortKey>(restoredReviewState.suggestionSortKey ?? "confidence");
  const [filterSameArtist, setFilterSameArtist] = useState(Boolean(restoredReviewState.filterSameArtist));
  const [filterSameAlbum, setFilterSameAlbum] = useState(Boolean(restoredReviewState.filterSameAlbum));
  const [filterCloseTitle, setFilterCloseTitle] = useState(Boolean(restoredReviewState.filterCloseTitle));
  const [filterHasSeratoKey, setFilterHasSeratoKey] = useState(Boolean(restoredReviewState.filterHasSeratoKey));
  const [hideLinkedSuggestions, setHideLinkedSuggestions] = useState(Boolean(restoredReviewState.hideLinkedSuggestions));
  const [suggestionSearchQuery, setSuggestionSearchQuery] = useState(restoredReviewState.suggestionSearchQuery ?? "");
  const [suggestionPageSize, setSuggestionPageSize] = useState<SuggestionPageSize>(restoredReviewState.suggestionPageSize ?? 50);
  const [suggestionPage, setSuggestionPage] = useState(restoredReviewState.suggestionPage ?? 1);
  const [suggestionManualAcceptedCount, setSuggestionManualAcceptedCount] = useState(restoredReviewState.suggestionManualAcceptedCount ?? 0);
  const [suggestionsRestoredFromSession, setSuggestionsRestoredFromSession] = useState(restoredSuggestionsOnLoad.length > 0);
  const [bulkPreviewOpen, setBulkPreviewOpen] = useState(false);
  const [bulkAccepting, setBulkAccepting] = useState(false);
  const [bulkAcceptSummary, setBulkAcceptSummary] = useState<BulkAcceptSummary | null>(null);
  const [acceptedLinkFilter, setAcceptedLinkFilter] = useState<AcceptedLinkFilter>("all");
  const [acceptedLinkSearchQuery, setAcceptedLinkSearchQuery] = useState("");
  const [replaceSeratoLink, setReplaceSeratoLink] = useState<ReplaceSeratoLinkState | null>(null);
  const [seratoPrepareAttempted, setSeratoPrepareAttempted] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );
  const reviewFiltersInitializedRef = useRef(false);

  const allSortedTracks = useCallback((): SpotifyTrack[] => {
    const ids = [...folders.flatMap((folder) => folder.trackIds), ...unclassified];
    return ids
      .map((id) => trackMap.get(id))
      .filter((track): track is SpotifyTrack => track !== undefined);
  }, [folders, trackMap, unclassified]);

  const mappingCoverage = useMemo(() => {
    const tracks = allSortedTracks();
    const withIsrc = tracks.filter((track) => Boolean(track.isrc)).length;
    const linked = tracks.filter((track) => Boolean(seratoLinks[track.id])).length;
    const withSeratoHarmonic = tracks.filter(hasCompleteSeratoData).length;
    return {
      withIsrc,
      linked,
      withSeratoHarmonic,
      remaining: Math.max(0, tracks.length - linked),
    };
  }, [allSortedTracks, seratoLinks]);

  const seratoWorkflowStatus = useMemo(() => {
    const tracks = allSortedTracks();
    const totalTracks = tracks.length;
    const seratoReady = Boolean(seratoSummary && seratoSummary.totalXml > 0);
    const isrcOk = totalTracks > 0 && mappingCoverage.withIsrc === totalTracks;
    const suggestionsLoaded = seratoSuggestions.length > 0;
    const acceptedManualLinks = Object.values(seratoLinks).filter((link) => link.validationStatus === "linked_manual").length;

    return {
      totalTracks,
      seratoReady,
      isrcOk,
      suggestionsLoaded,
      acceptedManualLinks,
    };
  }, [allSortedTracks, mappingCoverage.withIsrc, seratoLinks, seratoSuggestions.length, seratoSummary]);

  const acceptedSeratoLinks = useMemo(() => {
    const allLinks: AcceptedSeratoLinkView[] = Object.entries(seratoLinks)
      .map(([trackId, link]) => {
        const track = trackMap.get(trackId);
        if (!track) return null;
        return {
          track,
          link,
          hasHarmonic: track.harmonicSource === "serato_tidal" && typeof track.bpm === "number" && Boolean(track.camelotKey),
        };
      })
      .filter((item): item is AcceptedSeratoLinkView => item !== null)
      .sort((left, right) => {
        const artistCompare = artistLabel(left.track).localeCompare(artistLabel(right.track), "fr", { sensitivity: "base" });
        if (artistCompare !== 0) return artistCompare;
        return left.track.name.localeCompare(right.track.name, "fr", { sensitivity: "base" });
      });

    const counts = {
      total: allLinks.length,
      manual: allLinks.filter((item) => item.link.validationStatus === "linked_manual").length,
      unverified: allLinks.filter((item) => item.link.validationStatus === "linked_unverified").length,
      verified: allLinks.filter((item) => item.link.validationStatus === "linked_verified").length,
      withHarmonic: allLinks.filter((item) => item.hasHarmonic).length,
      withoutHarmonic: allLinks.filter((item) => !item.hasHarmonic).length,
    };

    const filtered = allLinks.filter((item) => {
      if (acceptedLinkFilter === "manual" && item.link.validationStatus !== "linked_manual") return false;
      if (acceptedLinkFilter === "unverified" && item.link.validationStatus !== "linked_unverified") return false;
      if (acceptedLinkFilter === "verified" && item.link.validationStatus !== "linked_verified") return false;
      if (acceptedLinkFilter === "withHarmonic" && !item.hasHarmonic) return false;
      if (acceptedLinkFilter === "withoutHarmonic" && item.hasHarmonic) return false;
      if (!acceptedLinkMatchesSearch(item, acceptedLinkSearchQuery)) return false;
      return true;
    });

    return { all: allLinks, filtered, counts };
  }, [acceptedLinkFilter, acceptedLinkSearchQuery, seratoLinks, trackMap]);

  const trackLocationById = useMemo(() => {
    const locations = new Map<string, string>();
    for (const trackId of unclassified) locations.set(trackId, "unclassified");
    for (const folder of folders) {
      for (const trackId of folder.trackIds) locations.set(trackId, folder.id);
    }
    return locations;
  }, [folders, unclassified]);

  const suggestionReview = useMemo(() => {
    const enriched = seratoSuggestions.map((suggestion) => {
      const track = trackMap.get(suggestion.spotifyTrackId);
      return {
        suggestion,
        track,
        data: getSuggestionReviewData(suggestion, track),
        location: trackLocationById.get(suggestion.spotifyTrackId) ?? "unknown",
      };
    });

    const filtered = enriched
      .filter(({ suggestion, track, data, location }) => {
        if (suggestionStatusFilter !== "all" && suggestion.status !== suggestionStatusFilter) return false;
        if (suggestionFolderFilter !== "all" && location !== suggestionFolderFilter) return false;
        if (filterSameArtist && !data.sameArtist) return false;
        if (filterSameAlbum && !data.sameAlbum) return false;
        if (filterCloseTitle && !data.sameTitle) return false;
        if (filterHasSeratoKey && !suggestion.seratoHasHarmonic) return false;
        if (hideLinkedSuggestions && seratoLinks[suggestion.spotifyTrackId]) return false;
        if (!suggestionMatchesSearch(suggestion, track, suggestionSearchQuery)) return false;
        return true;
      })
      .sort((left, right) => {
        const leftIgnored = left.suggestion.status === "ignored" ? 1 : 0;
        const rightIgnored = right.suggestion.status === "ignored" ? 1 : 0;
        if (leftIgnored !== rightIgnored) return leftIgnored - rightIgnored;

        if (suggestionSortKey === "confidence") {
          const rank = confidenceRank(left.data.confidence) - confidenceRank(right.data.confidence);
          if (rank !== 0) return rank;
        }

        const getSortValue = (item: typeof left) => {
          switch (suggestionSortKey) {
            case "spotifyArtist":
              return item.track ? artistLabel(item.track) : item.suggestion.artist ?? "";
            case "spotifyTitle":
              return item.track?.name ?? item.suggestion.title ?? "";
            case "spotifyAlbum":
              return item.track?.album?.name ?? item.suggestion.album ?? "";
            case "tidalArtist":
              return item.suggestion.tidalArtist ?? "";
            case "tidalAlbum":
              return item.suggestion.tidalAlbum ?? "";
            case "confidence":
            default:
              return item.track ? artistLabel(item.track) : item.suggestion.artist ?? "";
          }
        };

        return getSortValue(left).localeCompare(getSortValue(right), "fr", { sensitivity: "base" });
      });

    const filteredCount = filtered.length;
    const pageSizeNumber = suggestionPageSize === "all" ? Math.max(filteredCount, 1) : suggestionPageSize;
    const totalPages = suggestionPageSize === "all" ? 1 : Math.max(1, Math.ceil(filteredCount / pageSizeNumber));
    const safePage = Math.min(Math.max(1, suggestionPage), totalPages);
    const pageStartIndex = suggestionPageSize === "all" ? 0 : (safePage - 1) * pageSizeNumber;
    const pageEndIndex = suggestionPageSize === "all" ? filteredCount : Math.min(filteredCount, pageStartIndex + pageSizeNumber);
    const paged = filtered.slice(pageStartIndex, pageEndIndex);

    return {
      visible: filtered,
      paged,
      activeCount: seratoSuggestions.filter((suggestion) => suggestion.status === "active").length,
      ignoredCount: seratoSuggestions.filter((suggestion) => suggestion.status === "ignored").length,
      strongCount: enriched.filter((item) => item.data.confidence === "strong").length,
      mediumCount: enriched.filter((item) => item.data.confidence === "medium").length,
      weakCount: enriched.filter((item) => item.data.confidence === "weak").length,
      loadedCount: seratoSuggestions.length,
      filteredCount,
      page: safePage,
      totalPages,
      pageStart: filteredCount === 0 ? 0 : pageStartIndex + 1,
      pageEnd: pageEndIndex,
    };
  }, [
    filterCloseTitle,
    filterHasSeratoKey,
    filterSameAlbum,
    filterSameArtist,
    hideLinkedSuggestions,
    seratoLinks,
    seratoSuggestions,
    suggestionFolderFilter,
    suggestionPage,
    suggestionPageSize,
    suggestionSearchQuery,
    suggestionSortKey,
    suggestionStatusFilter,
    trackLocationById,
    trackMap,
  ]);

  const bulkStrongCandidates = useMemo(() =>
    suggestionReview.visible.filter(({ suggestion, track, data }) =>
      suggestion.status === "active"
      && data.confidence === "strong"
      && Boolean(track)
      && Boolean(suggestion.tidalId)
      && Boolean(suggestion.seratoHasHarmonic)
      && !seratoLinks[suggestion.spotifyTrackId],
    ),
  [seratoLinks, suggestionReview.visible]);

  useEffect(() => {
    if (!reviewFiltersInitializedRef.current) {
      reviewFiltersInitializedRef.current = true;
      return;
    }
    setSuggestionPage(1);
  }, [
    filterCloseTitle,
    filterHasSeratoKey,
    filterSameAlbum,
    filterSameArtist,
    hideLinkedSuggestions,
    suggestionFolderFilter,
    suggestionPageSize,
    suggestionSearchQuery,
    suggestionSortKey,
    suggestionStatusFilter,
  ]);

  useEffect(() => {
    if (suggestionPage > suggestionReview.totalPages) {
      setSuggestionPage(suggestionReview.totalPages);
    }
  }, [suggestionPage, suggestionReview.totalPages]);

  useEffect(() => {
    if (seratoSuggestions.length > 0) {
      writeStoredSuggestions(seratoSuggestions);
    } else {
      try {
        sessionStorage.removeItem(SERATO_SUGGESTIONS_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
  }, [seratoSuggestions]);

  useEffect(() => {
    const shouldPersist =
      seratoSuggestions.length > 0
      || suggestionImportSummary !== null
      || suggestionManualAcceptedCount > 0;

    if (!shouldPersist) {
      try {
        sessionStorage.removeItem(SERATO_SUGGESTIONS_REVIEW_STATE_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
      return;
    }

    writeStoredReviewState({
      suggestionImportSummary,
      suggestionStatusFilter,
      suggestionFolderFilter,
      suggestionSortKey,
      filterSameArtist,
      filterSameAlbum,
      filterCloseTitle,
      filterHasSeratoKey,
      hideLinkedSuggestions,
      suggestionSearchQuery,
      suggestionPageSize,
      suggestionPage,
      suggestionManualAcceptedCount,
    });
  }, [
    filterCloseTitle,
    filterHasSeratoKey,
    filterSameAlbum,
    filterSameArtist,
    hideLinkedSuggestions,
    seratoSuggestions.length,
    suggestionFolderFilter,
    suggestionImportSummary,
    suggestionManualAcceptedCount,
    suggestionPage,
    suggestionPageSize,
    suggestionSearchQuery,
    suggestionSortKey,
    suggestionStatusFilter,
  ]);

  useEffect(() => {
    let cancelled = false;

    async function loadSeratoStatus() {
      setSeratoLoading(true);
      setSeratoMessage(null);
      try {
        const [health, summary] = await Promise.all([
          fetchSeratoTidalHealth(),
          fetchSeratoTidalSummary(),
        ]);
        if (!cancelled) {
          setSeratoHealth(health);
          setSeratoSummary(summary);
        }
      } catch (error) {
        if (!cancelled) {
          setSeratoMessage(error instanceof Error ? error.message : "Lecture Serato TIDAL impossible.");
        }
      } finally {
        if (!cancelled) setSeratoLoading(false);
      }
    }

    void loadSeratoStatus();
    return () => { cancelled = true; };
  }, []);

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

  async function handleLoadSeratoTidal() {
    setSeratoLoading(true);
    setSeratoMessage(null);
    try {
      const [health, summary] = await Promise.all([
        fetchSeratoTidalHealth(),
        fetchSeratoTidalSummary(true),
      ]);
      setSeratoHealth(health);
      setSeratoSummary(summary);
      setSeratoMessage("Analyses Serato disponibles. Il faut une correspondance Spotify -> TIDAL pour appliquer les donnees.");
    } catch (error) {
      setSeratoMessage(error instanceof Error ? error.message : "Lecture Serato TIDAL impossible.");
    } finally {
      setSeratoLoading(false);
    }
  }

  async function handlePrepareSeratoData() {
    setSeratoPrepareAttempted(true);
    setSeratoLoading(true);
    setSeratoMessage(null);

    try {
      const [health, summary] = await Promise.all([
        fetchSeratoTidalHealth(),
        fetchSeratoTidalSummary(true),
      ]);
      setSeratoHealth(health);
      setSeratoSummary(summary);

      const tracks = allSortedTracks();
      const diagnostic = {
        total: tracks.length,
        withIsrc: tracks.filter((track) => Boolean(track.isrc)).length,
        withoutIsrc: tracks.filter((track) => !track.isrc).length,
      };
      setIsrcDiagnostic(diagnostic);

      if (seratoSuggestions.length > 0) {
        setSeratoMessage(
          `Donnees Serato preparees : analyses chargees, ${diagnostic.withIsrc}/${diagnostic.total} ISRC Spotify, ${seratoSuggestions.length} suggestion(s) disponible(s), ${mappingCoverage.linked} lien(s) deja accepte(s).`,
        );
        return;
      }

      setSeratoMessage(
        "Analyses Serato chargees. Aucune suggestion n'est encore chargee : selectionne le fichier suggestions CSV genere depuis la base locale Serato.",
      );
    } catch (error) {
      setSeratoMessage(error instanceof Error ? error.message : "Preparation Serato impossible.");
    } finally {
      setSeratoLoading(false);
    }
  }

  function handleDiagnoseIsrc() {
    const tracks = allSortedTracks();
    const diagnostic = {
      total: tracks.length,
      withIsrc: tracks.filter((track) => Boolean(track.isrc)).length,
      withoutIsrc: tracks.filter((track) => !track.isrc).length,
    };
    setIsrcDiagnostic(diagnostic);

    if (import.meta.env.DEV) {
      console.table(tracks.slice(0, 10).map((track) => ({
        title: track.name,
        artist: artistLabel(track),
        spotifyId: track.id,
        isrc: track.isrc,
      })));
      console.debug("[ISRC Diagnostic]", diagnostic);
    }
  }

  function handleExportSpotifyIsrcCsv() {
    const rows = allSortedTracks().map((track) => [
      track.id,
      track.isrc,
      track.name,
      artistLabel(track),
      track.album?.name,
      track.duration_ms,
      track.uri,
    ]);
    downloadCsv(
      "playlistindivharmix_spotify_isrc_export.csv",
      ["spotifyTrackId", "isrc", "title", "artist", "album", "durationMs", "spotifyUri"],
      rows,
    );
  }

  function handleExportMappingTemplateCsv() {
    const rows = allSortedTracks().map((track) => [
      track.id,
      track.isrc,
      track.name,
      artistLabel(track),
      track.album?.name,
      "",
      "",
      "",
      "",
      "",
      "",
    ]);
    downloadCsv(
      "playlistindivharmix_isrc_tidal_mapping_template.csv",
      ["spotifyTrackId", "isrc", "title", "artist", "album", "tidalId", "tidalTitle", "tidalArtist", "tidalAlbum", "tidalIsrc", "validationSource"],
      rows,
    );
  }

  function resolveTrackForCsvRow(
    row: CsvMappingRow,
    trackById: Map<string, SpotifyTrack>,
    isrcCounts: Map<string, number>,
    trackByUniqueIsrc: Map<string, SpotifyTrack>,
  ): SpotifyTrack | undefined {
    if (row.spotifyTrackId) return trackById.get(row.spotifyTrackId);
    if (!row.isrc) return undefined;

    const isrc = row.isrc.toUpperCase();
    if ((isrcCounts.get(isrc) ?? 0) !== 1) return undefined;
    return trackByUniqueIsrc.get(isrc);
  }

  function buildTrackLookup() {
    const tracks = allSortedTracks();
    const trackById = new Map(tracks.map((track) => [track.id, track]));
    const isrcCounts = new Map<string, number>();
    for (const track of tracks) {
      if (!track.isrc) continue;
      const isrc = track.isrc.toUpperCase();
      isrcCounts.set(isrc, (isrcCounts.get(isrc) ?? 0) + 1);
    }
    const trackByUniqueIsrc = new Map(
      tracks
        .filter((track) => track.isrc && isrcCounts.get(track.isrc.toUpperCase()) === 1)
        .map((track) => [track.isrc?.toUpperCase() ?? "", track]),
    );
    return { tracks, trackById, isrcCounts, trackByUniqueIsrc };
  }

  async function handleSuggestionCsvFileSelected(file: File) {
    setSuggestionImporting(true);
    setSuggestionImportSummary(null);
    setSeratoMessage(null);

    const summary: SuggestionImportSummary = {
      linesRead: 0,
      associated: 0,
      ignored: 0,
      duplicates: 0,
      formatErrors: 0,
    };

    try {
      const parsed = parseMappingCsv(await file.text());
      summary.linesRead = parsed.rows.length;
      summary.formatErrors = parsed.formatErrors;

      const { trackById, isrcCounts, trackByUniqueIsrc } = buildTrackLookup();
      const seen = new Set<string>();
      const harmonicAvailabilityByTidalId = new Map<string, boolean>();
      const suggestions: SeratoSuggestion[] = [];

      for (const row of parsed.rows) {
        const tidalId = row.tidalId?.trim();
        if (!tidalId) {
          summary.ignored += 1;
          continue;
        }

        const track = resolveTrackForCsvRow(row, trackById, isrcCounts, trackByUniqueIsrc);
        if (!track) {
          summary.ignored += 1;
          continue;
        }

        const key = `${track.id}:${tidalId}`;
        if (seen.has(key)) {
          summary.duplicates += 1;
          continue;
        }
        seen.add(key);

        let seratoHasHarmonic = harmonicAvailabilityByTidalId.get(tidalId);
        if (seratoHasHarmonic === undefined) {
          try {
            const metadata = await fetchSeratoTidalMetadataById(tidalId);
            seratoHasHarmonic = Boolean(metadata && (typeof metadata.bpm === "number" || metadata.camelotKey || metadata.musicalKey));
          } catch {
            seratoHasHarmonic = false;
          }
          harmonicAvailabilityByTidalId.set(tidalId, seratoHasHarmonic);
        }

        suggestions.push({
          id: key,
          spotifyTrackId: track.id,
          isrc: row.isrc ?? track.isrc,
          title: row.title ?? track.name,
          artist: row.artist ?? artistLabel(track),
          album: row.album ?? track.album?.name,
          durationMs: row.durationMs ? row.durationMs : String(track.duration_ms),
          tidalId,
          tidalTitle: row.tidalTitle,
          tidalArtist: row.tidalArtist,
          tidalAlbum: row.tidalAlbum,
          tidalYear: row.tidalYear,
          tidalKey: row.tidalKey,
          tidalIsrc: row.tidalIsrc,
          validationSource: row.validationSource,
          suggestionReason: row.suggestionReason,
          seratoHasHarmonic,
          status: "active",
        });
        summary.associated += 1;
      }

      setSeratoSuggestions(suggestions);
      setSuggestionImportSummary(summary);
      setSuggestionManualAcceptedCount(0);
      setBulkAcceptSummary(null);
      setSuggestionsRestoredFromSession(false);
      setSeratoMessage(`Suggestions Serato chargees : ${summary.associated} associee(s), aucune application automatique.`);
    } catch (error) {
      summary.formatErrors += 1;
      setSuggestionImportSummary(summary);
      setSeratoMessage(error instanceof Error ? error.message : "Import suggestions impossible.");
    } finally {
      setSuggestionImporting(false);
      if (suggestionCsvInputRef.current) suggestionCsvInputRef.current.value = "";
    }
  }

  async function handleCsvFileSelected(file: File) {
    setCsvImporting(true);
    setCsvImportSummary(null);
    setSeratoMessage(null);

    const summary: CsvImportSummary = {
      linesRead: 0,
      applied: 0,
      verifiedIsrc: 0,
      unverified: 0,
      isrcMismatches: 0,
      emptyTidalIds: 0,
      missingTidalIds: 0,
      missingSpotifyTrackIds: 0,
      ambiguousIsrcs: 0,
      formatErrors: 0,
      duplicates: 0,
    };

    try {
      const parsed = parseMappingCsv(await file.text());
      const rows = parsed.rows;
      summary.linesRead = rows.length;
      summary.formatErrors = parsed.formatErrors;

      const tracks = allSortedTracks();
      const trackById = new Map(tracks.map((track) => [track.id, track]));
      const isrcCounts = new Map<string, number>();
      for (const track of tracks) {
        if (!track.isrc) continue;
        const isrc = track.isrc.toUpperCase();
        isrcCounts.set(isrc, (isrcCounts.get(isrc) ?? 0) + 1);
      }
      const trackByUniqueIsrc = new Map(
        tracks
          .filter((track) => track.isrc && isrcCounts.get(track.isrc.toUpperCase()) === 1)
          .map((track) => [track.isrc?.toUpperCase() ?? "", track]),
      );
      const seenSpotifyIds = new Set<string>();

      for (const row of rows) {
        const tidalId = row.tidalId?.trim();
        if (!tidalId) {
          summary.emptyTidalIds += 1;
          continue;
        }

        let track: SpotifyTrack | undefined;
        if (row.spotifyTrackId) {
          track = trackById.get(row.spotifyTrackId);
          if (!track) {
            summary.missingSpotifyTrackIds += 1;
            continue;
          }
        } else if (row.isrc) {
          const isrc = row.isrc.toUpperCase();
          const count = isrcCounts.get(isrc) ?? 0;
          if (count > 1) {
            summary.ambiguousIsrcs += 1;
            continue;
          }
          track = trackByUniqueIsrc.get(isrc);
          if (!track) {
            summary.missingSpotifyTrackIds += 1;
            continue;
          }
        } else {
          summary.formatErrors += 1;
          continue;
        }

        if (seenSpotifyIds.has(track.id)) {
          summary.duplicates += 1;
          continue;
        }
        seenSpotifyIds.add(track.id);

        const tidalIsrc = row.tidalIsrc?.trim().toUpperCase();
        const spotifyIsrc = (track.isrc ?? row.isrc)?.trim().toUpperCase();
        if (tidalIsrc && spotifyIsrc && tidalIsrc !== spotifyIsrc) {
          summary.isrcMismatches += 1;
          continue;
        }

        const metadata = await fetchSeratoTidalMetadataById(tidalId);
        if (!metadata) {
          summary.missingTidalIds += 1;
          continue;
        }

        const validationStatus = tidalIsrc && spotifyIsrc && tidalIsrc === spotifyIsrc
          ? "linked_verified"
          : "linked_unverified";
        if (validationStatus === "linked_verified") {
          summary.verifiedIsrc += 1;
        } else {
          summary.unverified += 1;
        }

        linkTrackToSeratoTidal(
          track.id,
          tidalId,
          validationStatus,
          validationStatus === "linked_verified" ? "tidal_isrc" : row.validationSource ?? "csv_unverified",
          {
            tidalTitle: row.tidalTitle,
            tidalArtist: row.tidalArtist,
            tidalAlbum: row.tidalAlbum,
            tidalIsrc: row.tidalIsrc,
          },
        );
        applySeratoTidalMetadata(track.id, metadata);
        summary.applied += 1;
      }

      setCsvImportSummary(summary);
      setSeratoMessage(`Mapping CSV importe : ${summary.applied} applique(s), ${summary.verifiedIsrc} verifie(s) ISRC, ${summary.unverified} non verifie(s).`);
    } catch (error) {
      summary.formatErrors += 1;
      setCsvImportSummary(summary);
      setSeratoMessage(error instanceof Error ? error.message : "Import CSV impossible.");
    } finally {
      setCsvImporting(false);
      if (csvInputRef.current) csvInputRef.current.value = "";
    }
  }

  async function handleAcceptSuggestion(suggestion: SeratoSuggestion) {
    const track = getTrack(suggestion.spotifyTrackId);
    if (!track) {
      setSeratoMessage("Morceau Spotify introuvable pour cette suggestion.");
      return;
    }

    try {
      const metadata = await fetchSeratoTidalMetadataById(suggestion.tidalId);
      if (!metadata) {
        setSeratoMessage("ID TIDAL introuvable dans les analyses Serato.");
        return;
      }

      const spotifyIsrc = (track.isrc ?? suggestion.isrc ?? "").trim().toUpperCase();
      const tidalIsrc = (suggestion.tidalIsrc ?? "").trim().toUpperCase();
      const validationStatus = tidalIsrc && spotifyIsrc && tidalIsrc === spotifyIsrc
        ? "linked_verified"
        : "linked_manual";
      const validationSource = validationStatus === "linked_verified"
        ? "tidal_isrc"
        : "serato_sqlite_suggestion_manual";

      linkTrackToSeratoTidal(track.id, suggestion.tidalId, validationStatus, validationSource, knownTidalDetailsFromSuggestion(suggestion));
      applySeratoTidalMetadata(track.id, metadata);
      setSeratoSuggestions((prev) => prev.filter((item) => item.id !== suggestion.id));
      setSuggestionManualAcceptedCount((count) => count + 1);
      setSeratoMessage(
        validationStatus === "linked_verified"
          ? "Suggestion appliquee avec validation ISRC exacte."
          : "Suggestion appliquee comme lien manuel non verifie ISRC.",
      );
    } catch (error) {
      setSeratoMessage(error instanceof Error ? error.message : "Application de la suggestion impossible.");
    }
  }

  function handleIgnoreSuggestion(suggestionId: string) {
    setSeratoSuggestions((prev) =>
      prev.map((suggestion) =>
        suggestion.id === suggestionId ? { ...suggestion, status: "ignored" } : suggestion,
      ),
    );
  }

  function handleRestoreSuggestion(suggestionId: string) {
    setSeratoSuggestions((prev) =>
      prev.map((suggestion) =>
        suggestion.id === suggestionId ? { ...suggestion, status: "active" } : suggestion,
      ),
    );
  }

  function handleResetSuggestionReview() {
    clearStoredSuggestionReview();
    setSeratoSuggestions([]);
    setSuggestionImportSummary(null);
    setSuggestionStatusFilter("active");
    setSuggestionFolderFilter("all");
    setSuggestionSortKey("confidence");
    setFilterSameArtist(false);
    setFilterSameAlbum(false);
    setFilterCloseTitle(false);
    setFilterHasSeratoKey(false);
    setHideLinkedSuggestions(false);
    setSuggestionSearchQuery("");
    setSuggestionPageSize(50);
    setSuggestionPage(1);
    setSuggestionManualAcceptedCount(0);
    setSuggestionsRestoredFromSession(false);
    setBulkPreviewOpen(false);
    setBulkAcceptSummary(null);
    setSeratoMessage("Revue suggestions reinitialisee.");
  }

  async function handleConfirmBulkAcceptStrongSuggestions() {
    const candidates = bulkStrongCandidates;
    if (candidates.length === 0) {
      setBulkPreviewOpen(false);
      setSeratoMessage("Aucune suggestion forte visible eligible.");
      return;
    }

    setBulkAccepting(true);
    const summary: BulkAcceptSummary = {
      accepted: 0,
      alreadyLinked: 0,
      missingTidalIds: 0,
      missingSeratoData: 0,
      verifiedIsrc: 0,
    };
    const acceptedSuggestionIds = new Set<string>();

    for (const { suggestion, track } of candidates) {
      if (!track) {
        summary.missingSeratoData += 1;
        continue;
      }

      if (seratoLinks[suggestion.spotifyTrackId]) {
        summary.alreadyLinked += 1;
        continue;
      }

      let metadata;
      try {
        metadata = await fetchSeratoTidalMetadataById(suggestion.tidalId);
      } catch {
        metadata = null;
      }

      if (!metadata) {
        summary.missingTidalIds += 1;
        continue;
      }

      const hasSeratoData = typeof metadata.bpm === "number" || Boolean(metadata.camelotKey || metadata.musicalKey);
      if (!hasSeratoData) {
        summary.missingSeratoData += 1;
        continue;
      }

      const spotifyIsrc = (track.isrc ?? suggestion.isrc ?? "").trim().toUpperCase();
      const tidalIsrc = (suggestion.tidalIsrc ?? "").trim().toUpperCase();
      const validationStatus = tidalIsrc && spotifyIsrc && tidalIsrc === spotifyIsrc
        ? "linked_verified"
        : "linked_manual";

      if (validationStatus === "linked_verified") summary.verifiedIsrc += 1;

      linkTrackToSeratoTidal(
        track.id,
        suggestion.tidalId,
        validationStatus,
        validationStatus === "linked_verified" ? "tidal_isrc" : "serato_sqlite_bulk_strong_manual",
        knownTidalDetailsFromSuggestion(suggestion),
      );
      applySeratoTidalMetadata(track.id, metadata);
      acceptedSuggestionIds.add(suggestion.id);
      summary.accepted += 1;
    }

    if (acceptedSuggestionIds.size > 0) {
      setSeratoSuggestions((prev) => prev.filter((suggestion) => !acceptedSuggestionIds.has(suggestion.id)));
      setSuggestionManualAcceptedCount((count) => count + acceptedSuggestionIds.size);
    }

    setBulkAcceptSummary(summary);
    setBulkAccepting(false);
    setBulkPreviewOpen(false);
    setSeratoMessage(
      `Acceptation groupee terminee : ${summary.accepted} acceptee(s), ${summary.verifiedIsrc} verifiee(s) ISRC, ${summary.missingTidalIds} tidalId introuvable(s), ${summary.missingSeratoData} sans donnees Serato.`,
    );
  }

  function handleOpenTidal(tidalId: string) {
    window.open(`https://tidal.com/browse/track/${encodeURIComponent(tidalId)}`, "_blank", "noopener,noreferrer");
  }

  async function handleCopyTidalId(tidalId: string) {
    try {
      await navigator.clipboard.writeText(tidalId);
      setSeratoMessage(`tidalId copie : ${tidalId}`);
    } catch {
      setSeratoMessage(`tidalId : ${tidalId}`);
    }
  }

  function findKnownSuggestion(trackId: string, tidalId: string): SeratoSuggestion | undefined {
    return seratoSuggestions.find((suggestion) =>
      suggestion.spotifyTrackId === trackId && suggestion.tidalId === tidalId,
    ) ?? seratoSuggestions.find((suggestion) => suggestion.tidalId === tidalId);
  }

  function restoreSuggestionFromLink(track: SpotifyTrack, link: SeratoLink) {
    const source = link.validationSource ?? "";
    if (!source.includes("suggestion") && !source.includes("bulk_strong")) return;

    const suggestionId = `${track.id}:${link.tidalId}`;
    setSeratoSuggestions((prev) => {
      if (prev.some((suggestion) => suggestion.id === suggestionId)) return prev;
      return [
        ...prev,
        {
          id: suggestionId,
          spotifyTrackId: track.id,
          isrc: track.isrc,
          title: track.name,
          artist: artistLabel(track),
          album: track.album?.name,
          durationMs: String(track.duration_ms),
          tidalId: link.tidalId,
          tidalTitle: link.tidalTitle,
          tidalArtist: link.tidalArtist,
          tidalAlbum: link.tidalAlbum,
          tidalIsrc: link.tidalIsrc,
          validationSource: link.validationSource,
          suggestionReason: "Restauree apres deliaison depuis l'audit",
          seratoHasHarmonic: track.harmonicSource === "serato_tidal" && (typeof track.bpm === "number" || Boolean(track.camelotKey || track.musicalKey)),
          status: "active",
        },
      ];
    });
  }

  function handleUnlinkAcceptedSeratoLink(item: AcceptedSeratoLinkView) {
    const confirmed = window.confirm(
      `Delier le lien Serato du morceau "${item.track.name}" ?\n\nCela retire seulement le lien local Spotify -> TIDAL et les donnees Serato appliquees dans PlaylistIndivHarmix. Aucun fichier Serato et aucune playlist Spotify ne seront modifies.`,
    );
    if (!confirmed) return;

    restoreSuggestionFromLink(item.track, item.link);
    unlinkTrackFromSeratoTidal(item.track.id);
    setSeratoMessage(`Lien Serato retire pour "${item.track.name}". Le morceau revient a mapper.`);
  }

  function handleStartReplaceSeratoLink(item: AcceptedSeratoLinkView) {
    setReplaceSeratoLink({
      trackId: item.track.id,
      nextTidalId: item.link.tidalId,
      loading: false,
      error: null,
    });
  }

  async function handleConfirmReplaceSeratoLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!replaceSeratoLink) return;

    const track = getTrack(replaceSeratoLink.trackId);
    if (!track) {
      setReplaceSeratoLink((state) => state ? { ...state, error: "Morceau Spotify introuvable." } : state);
      return;
    }

    const cleanTidalId = replaceSeratoLink.nextTidalId.trim();
    if (!cleanTidalId) {
      setReplaceSeratoLink((state) => state ? { ...state, error: "Saisis un ID TIDAL." } : state);
      return;
    }

    setReplaceSeratoLink((state) => state ? { ...state, loading: true, error: null } : state);
    try {
      const metadata = await fetchSeratoTidalMetadataById(cleanTidalId);
      if (!metadata) {
        setReplaceSeratoLink((state) => state ? { ...state, loading: false, error: "ID TIDAL introuvable dans les analyses Serato." } : state);
        return;
      }

      const knownSuggestion = findKnownSuggestion(track.id, cleanTidalId);
      const currentLink = seratoLinks[track.id];
      const knownDetails = knownTidalDetailsFromSuggestion(knownSuggestion) ?? (
        currentLink?.tidalId === cleanTidalId
          ? {
              tidalTitle: currentLink.tidalTitle,
              tidalArtist: currentLink.tidalArtist,
              tidalAlbum: currentLink.tidalAlbum,
              tidalIsrc: currentLink.tidalIsrc,
            }
          : undefined
      );
      const validationStatus = getValidationFromIsrc(track, knownDetails?.tidalIsrc);

      linkTrackToSeratoTidal(
        track.id,
        cleanTidalId,
        validationStatus,
        validationStatus === "linked_verified" ? "tidal_isrc" : "serato_audit_replace_manual",
        knownDetails,
      );
      applySeratoTidalMetadata(track.id, metadata);
      setReplaceSeratoLink(null);
      setSeratoMessage(
        validationStatus === "linked_verified"
          ? `Lien remplace pour "${track.name}" avec validation ISRC exacte.`
          : `Lien remplace pour "${track.name}" comme Serato manuel.`,
      );
    } catch (error) {
      setReplaceSeratoLink((state) => state
        ? { ...state, loading: false, error: error instanceof Error ? error.message : "Remplacement Serato impossible." }
        : state);
    }
  }

  function formatDurationMs(value: string | number | undefined): string {
    const ms = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(ms) || ms <= 0) return "--";
    const totalSeconds = Math.round(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  function formatSeratoCount(value: number | undefined): string {
    return typeof value === "number" ? value.toLocaleString("fr-FR") : "--";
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
          <button className="btn-new-folder" onClick={() => void handlePrepareSeratoData()} disabled={seratoLoading || suggestionImporting}>
            {seratoLoading ? "Preparation..." : "Preparer les donnees Serato"}
          </button>
          <button className="btn-new-folder" onClick={handlePrepareHarmonicOrder}>
            Preparer l'ordre harmonique
          </button>
          <button className="btn-export" onClick={() => setShowExportModal(true)}>
            Exporter la playlist triee
          </button>
        </div>
      </div>

      {harmonicWarning && <p className="status-msg warning">{harmonicWarning}</p>}
      <div className="serato-panel">
        <div className="serato-panel__header">
          <div>
            <h3 className="serato-panel__title">Source Serato TIDAL</h3>
            <p className="serato-panel__subtitle">
              Serato fournit les BPM et tonalites analyses. L'application essaie de retrouver les morceaux TIDAL correspondants pour appliquer ces donnees a la playlist Spotify. Les correspondances sures sont verifiees par ISRC. Les autres restent des suggestions a valider.
            </p>
            <p className="serato-panel__subtitle">
              ISRC = identifiant officiel d'un enregistrement musical. Si Spotify et TIDAL ont le meme ISRC, on considere que c'est le meme morceau.
            </p>
          </div>
          <button className="btn-serato-primary" onClick={() => void handlePrepareSeratoData()} disabled={seratoLoading || suggestionImporting}>
            {seratoLoading ? "Preparation..." : "Preparer les donnees Serato"}
          </button>
        </div>

        <div className="serato-status-row" aria-label="Etat de preparation Serato">
          <span className={`serato-status-badge${seratoWorkflowStatus.seratoReady ? " serato-status-badge--ok" : ""}`}>
            {seratoWorkflowStatus.seratoReady ? "Serato pret" : "Serato non charge"}
          </span>
          <span className={`serato-status-badge${seratoWorkflowStatus.isrcOk ? " serato-status-badge--ok" : " serato-status-badge--warn"}`}>
            {seratoWorkflowStatus.isrcOk ? "ISRC Spotify OK" : "ISRC Spotify a verifier"}
          </span>
          <span className={`serato-status-badge${seratoWorkflowStatus.suggestionsLoaded ? " serato-status-badge--ok" : " serato-status-badge--warn"}`}>
            {seratoWorkflowStatus.suggestionsLoaded ? "Suggestions chargees" : "Suggestions absentes"}
          </span>
          <span className="serato-status-badge">
            Liens manuels acceptes : {seratoWorkflowStatus.acceptedManualLinks}
          </span>
        </div>

        <div className="serato-workflow-state">
          <span>Analyses Serato chargees : {seratoWorkflowStatus.seratoReady ? "oui" : "non"}</span>
          <span>Dossier Serato trouve : {seratoHealth?.directoryExists ? "oui" : "non"}</span>
          <span>Analyses XML : {formatSeratoCount(seratoSummary?.totalXml)}</span>
          <span>Spotify avec ISRC : {mappingCoverage.withIsrc}/{seratoWorkflowStatus.totalTracks}</span>
          <span>Suggestions chargees : {seratoSuggestions.length}</span>
          <span>Suggestions a traiter : {suggestionReview.activeCount}</span>
          <span>Liens deja acceptes : {mappingCoverage.linked}</span>
        </div>

        {seratoPrepareAttempted && !seratoWorkflowStatus.suggestionsLoaded && (
          <div className="serato-next-step">
            <span>Aucune suggestion n'est chargee pour le moment.</span>
            <button className="btn-new-folder" onClick={() => suggestionCsvInputRef.current?.click()} disabled={suggestionImporting}>
              {suggestionImporting ? "Import..." : "Importer le fichier suggestions CSV"}
            </button>
          </div>
        )}

        <div className="serato-workflow">
          <h4>Workflow recommande</h4>
          <ol>
            <li>Charger la playlist Spotify.</li>
            <li>Cliquer sur "Preparer les donnees Serato".</li>
            <li>Verifier les suggestions Fortes.</li>
            <li>Utiliser "Accepter les suggestions fortes visibles" si les resultats sont coherents.</li>
            <li>Corriger dans "Liens Serato acceptes" si necessaire.</li>
            <li>Preparer l'ordre harmonique.</li>
            <li>Exporter la playlist triee.</li>
          </ol>
        </div>

        <details className="serato-advanced">
          <summary>Options avancees / Debug</summary>
          <div className="serato-advanced__grid">
            <div className="serato-advanced__item">
              <button className="btn-new-folder" onClick={handleExportSpotifyIsrcCsv}>
                Exporter CSV ISRC Spotify
              </button>
              <span>Export technique des IDs Spotify et ISRC.</span>
            </div>
            <div className="serato-advanced__item">
              <button className="btn-new-folder" onClick={handleExportMappingTemplateCsv}>
                Exporter template mapping ISRC -&gt; TIDAL
              </button>
              <span>Ancien workflow manuel pour completer des tidalId a la main.</span>
            </div>
            <div className="serato-advanced__item">
              <button className="btn-new-folder" onClick={() => csvInputRef.current?.click()} disabled={csvImporting}>
                {csvImporting ? "Import..." : "Importer mapping CSV"}
              </button>
              <span>Importe un mapping direct Spotify -&gt; TIDAL deja prepare.</span>
            </div>
            <div className="serato-advanced__item">
              <button className="btn-new-folder" onClick={() => suggestionCsvInputRef.current?.click()} disabled={suggestionImporting}>
                {suggestionImporting ? "Import..." : "Importer suggestions CSV"}
              </button>
              <span>Charge les suggestions generees depuis la base locale Serato.</span>
            </div>
            <div className="serato-advanced__item">
              <button className="btn-new-folder" onClick={handleDiagnoseIsrc}>
                Diagnostiquer ISRC Spotify
              </button>
              <span>Verifie combien de titres Spotify possedent un ISRC.</span>
            </div>
            <div className="serato-advanced__item">
              <button className="btn-new-folder" onClick={() => void handleLoadSeratoTidal()} disabled={seratoLoading}>
                {seratoLoading ? "Chargement..." : "Recharger analyses Serato TIDAL"}
              </button>
              <span>Recharge uniquement les analyses Serato locales.</span>
            </div>
          </div>
        </details>
        <input
          ref={csvInputRef}
          className="sr-only-file"
          type="file"
          accept=".csv,text/csv"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void handleCsvFileSelected(file);
          }}
        />
        <input
          ref={suggestionCsvInputRef}
          className="sr-only-file"
          type="file"
          accept=".csv,text/csv"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void handleSuggestionCsvFileSelected(file);
          }}
        />
        {isrcDiagnostic && (
          <div className="serato-panel__debug">
            <span>Total playlist : {isrcDiagnostic.total}</span>
            <span>Avec ISRC : {isrcDiagnostic.withIsrc}</span>
            <span>Sans ISRC : {isrcDiagnostic.withoutIsrc}</span>
          </div>
        )}
        {csvImportSummary && (
          <div className="serato-panel__debug">
            <span>Lues : {csvImportSummary.linesRead}</span>
            <span>Appliquees : {csvImportSummary.applied}</span>
            <span>Verifiees ISRC : {csvImportSummary.verifiedIsrc}</span>
            <span>Non verifiees : {csvImportSummary.unverified}</span>
            <span>ISRC differents : {csvImportSummary.isrcMismatches}</span>
            <span>tidalId vides : {csvImportSummary.emptyTidalIds}</span>
            <span>tidalId introuvables : {csvImportSummary.missingTidalIds}</span>
            <span>Spotify introuvables : {csvImportSummary.missingSpotifyTrackIds}</span>
            <span>ISRC ambigus : {csvImportSummary.ambiguousIsrcs}</span>
            <span>Format : {csvImportSummary.formatErrors}</span>
            <span>Doublons : {csvImportSummary.duplicates}</span>
          </div>
        )}
        {suggestionImportSummary && (
          <div className="serato-panel__debug">
            <span>Suggestions lues : {suggestionImportSummary.linesRead}</span>
            <span>Associees : {suggestionImportSummary.associated}</span>
            <span>Ignorees import : {suggestionImportSummary.ignored}</span>
            <span>Doublons : {suggestionImportSummary.duplicates}</span>
            <span>Format : {suggestionImportSummary.formatErrors}</span>
            <span>A traiter : {suggestionReview.activeCount}</span>
            <span>Ignorees revue : {suggestionReview.ignoredCount}</span>
          </div>
        )}
        {seratoMessage && <p className="serato-panel__message">{seratoMessage}</p>}
        {suggestionsRestoredFromSession && (
          <p className="serato-panel__message">
            Suggestions Serato restaurees depuis la session. Aucune donnee n'a ete appliquee automatiquement.
          </p>
        )}
      </div>

      {seratoSuggestions.length > 0 && (
        <section className="serato-review">
          <div className="serato-review__header">
            <div>
              <h3 className="serato-review__title">Revue suggestions Serato</h3>
              <p className="serato-review__warning">
                Ces suggestions ne sont pas verifiees par ISRC. Une acceptation manuelle applique les donnees Serato, mais le morceau doit etre controle humainement.
              </p>
            </div>
            <button className="track-action" onClick={handleResetSuggestionReview}>
              Reinitialiser revue suggestions
            </button>
          </div>

          <div className="serato-review__meta">
            <span>{suggestionReview.activeCount} a traiter</span>
            <span>{suggestionReview.ignoredCount} ignoree(s)</span>
            <span>{suggestionManualAcceptedCount} acceptee(s) manuellement</span>
            <span>Fort : {suggestionReview.strongCount}</span>
            <span>Moyen : {suggestionReview.mediumCount}</span>
            <span>Faible : {suggestionReview.weakCount}</span>
            <span>{suggestionReview.visible.length} affichee(s) sur {suggestionReview.loadedCount} suggestion(s) chargee(s)</span>
          </div>

          <div className="serato-review__bulk">
            <span>Action groupee manuelle : seules les suggestions Fortes visibles seront acceptees comme Serato manuel.</span>
            <button
              className="btn-modal-confirm"
              onClick={() => setBulkPreviewOpen(true)}
              disabled={bulkStrongCandidates.length === 0 || bulkAccepting}
            >
              Accepter les suggestions fortes visibles ({bulkStrongCandidates.length})
            </button>
          </div>

          {bulkAcceptSummary && (
            <div className="serato-panel__debug">
              <span>Groupe acceptees : {bulkAcceptSummary.accepted}</span>
              <span>Deja liees : {bulkAcceptSummary.alreadyLinked}</span>
              <span>tidalId introuvables : {bulkAcceptSummary.missingTidalIds}</span>
              <span>Sans donnees Serato : {bulkAcceptSummary.missingSeratoData}</span>
              <span>Verifiees ISRC : {bulkAcceptSummary.verifiedIsrc}</span>
            </div>
          )}

          <div className="serato-review__controls">
            <label className="serato-review__search">
              Recherche
              <span className="serato-review__search-box">
                <input
                  value={suggestionSearchQuery}
                  onChange={(event) => setSuggestionSearchQuery(event.target.value)}
                  placeholder="Artiste, titre, album, ISRC, tidalId..."
                />
                {suggestionSearchQuery && (
                  <button type="button" onClick={() => setSuggestionSearchQuery("")} aria-label="Effacer la recherche">
                    ×
                  </button>
                )}
              </span>
            </label>
            <label>
              Statut
              <select value={suggestionStatusFilter} onChange={(event) => setSuggestionStatusFilter(event.target.value as SuggestionStatusFilter)}>
                <option value="all">Toutes</option>
                <option value="active">Non traitees</option>
                <option value="ignored">Ignorees</option>
              </select>
            </label>
            <label>
              Dossier
              <select value={suggestionFolderFilter} onChange={(event) => setSuggestionFolderFilter(event.target.value)}>
                <option value="all">Tous les dossiers</option>
                <option value="unclassified">Non classes</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>{folder.name}</option>
                ))}
              </select>
            </label>
            <label>
              Tri
              <select value={suggestionSortKey} onChange={(event) => setSuggestionSortKey(event.target.value as SuggestionSortKey)}>
                <option value="confidence">Confiance</option>
                <option value="spotifyArtist">Artiste Spotify</option>
                <option value="spotifyTitle">Titre Spotify</option>
                <option value="spotifyAlbum">Album Spotify</option>
                <option value="tidalArtist">Artiste TIDAL</option>
                <option value="tidalAlbum">Album TIDAL</option>
              </select>
            </label>
            <label className="serato-review__toggle">
              <input type="checkbox" checked={filterSameArtist} onChange={(event) => setFilterSameArtist(event.target.checked)} />
              Meme artiste
            </label>
            <label className="serato-review__toggle">
              <input type="checkbox" checked={filterSameAlbum} onChange={(event) => setFilterSameAlbum(event.target.checked)} />
              Meme album
            </label>
            <label className="serato-review__toggle">
              <input type="checkbox" checked={filterCloseTitle} onChange={(event) => setFilterCloseTitle(event.target.checked)} />
              Titre proche
            </label>
            <label className="serato-review__toggle">
              <input type="checkbox" checked={filterHasSeratoKey} onChange={(event) => setFilterHasSeratoKey(event.target.checked)} />
              BPM/Key Serato dispo
            </label>
            <label className="serato-review__toggle">
              <input type="checkbox" checked={hideLinkedSuggestions} onChange={(event) => setHideLinkedSuggestions(event.target.checked)} />
              Masquer deja lies
            </label>
            <label>
              Par page
              <select
                value={String(suggestionPageSize)}
                onChange={(event) => {
                  const value = event.target.value;
                  setSuggestionPageSize(value === "all" ? "all" : Number(value) as SuggestionPageSize);
                }}
              >
                <option value="25">25</option>
                <option value="50">50</option>
                <option value="100">100</option>
                <option value="all">Toutes</option>
              </select>
            </label>
          </div>

          <div className="serato-review__pagination">
            <span>
              {suggestionReview.filteredCount > 0
                ? `Affichage ${suggestionReview.pageStart}-${suggestionReview.pageEnd} sur ${suggestionReview.filteredCount} suggestion(s) filtree(s)`
                : "Aucune suggestion filtree"}
            </span>
            <div className="serato-review__pager">
              <button
                className="track-action"
                onClick={() => setSuggestionPage((page) => Math.max(1, page - 1))}
                disabled={suggestionReview.page <= 1 || suggestionPageSize === "all"}
              >
                Precedent
              </button>
              <span>Page {suggestionReview.page} / {suggestionReview.totalPages}</span>
              <button
                className="track-action"
                onClick={() => setSuggestionPage((page) => Math.min(suggestionReview.totalPages, page + 1))}
                disabled={suggestionReview.page >= suggestionReview.totalPages || suggestionPageSize === "all"}
              >
                Suivant
              </button>
            </div>
          </div>

          <div className="serato-review__list">
            {suggestionReview.paged.map(({ suggestion, track, data }) => {
              const spotifyIsrc = track?.isrc ?? suggestion.isrc;
              const tidalIsrc = suggestion.tidalIsrc?.trim();
              const isVerifiedCandidate = Boolean(
                tidalIsrc && spotifyIsrc && tidalIsrc.toUpperCase() === spotifyIsrc.toUpperCase(),
              );

              return (
                <article key={suggestion.id} className={`serato-suggestion${suggestion.status === "ignored" ? " serato-suggestion--ignored" : ""}`}>
                  <div className="serato-suggestion__columns">
                    <div className="serato-suggestion__side">
                      <span className="serato-suggestion__label">Spotify</span>
                      <strong>{track?.name ?? suggestion.title ?? "Morceau introuvable"}</strong>
                      <span>{track ? artistLabel(track) : suggestion.artist}</span>
                      <span>{track?.album?.name ?? suggestion.album ?? "Album --"}</span>
                      <span>ISRC : {spotifyIsrc || "--"}</span>
                      <span>Duree : {formatDurationMs(track?.duration_ms ?? suggestion.durationMs)}</span>
                    </div>
                    <div className="serato-suggestion__side">
                      <span className="serato-suggestion__label">TIDAL / Serato</span>
                      <strong>{suggestion.tidalTitle || "Titre --"}</strong>
                      <span>{suggestion.tidalArtist || "Artiste --"}</span>
                      <span>{suggestion.tidalAlbum || "Album --"}</span>
                      <span>tidalId : {suggestion.tidalId}</span>
                      <span>Annee : {suggestion.tidalYear || "--"} · Key : {suggestion.tidalKey || "--"}</span>
                      <span>Analyse Serato : {suggestion.seratoHasHarmonic ? "BPM/Key dispo" : "non confirmee"}</span>
                      <span>ISRC TIDAL : {tidalIsrc || "--"}</span>
                      <span>Raison : {suggestion.suggestionReason || suggestion.validationSource || "--"}</span>
                    </div>
                  </div>

                  <div className="serato-suggestion__actions">
                    <span className={`serato-suggestion__confidence serato-suggestion__confidence--${data.confidence}`}>
                      {confidenceLabel(data.confidence)}
                    </span>
                    <span className={isVerifiedCandidate ? "serato-suggestion__badge serato-suggestion__badge--verified" : "serato-suggestion__badge"}>
                      {isVerifiedCandidate ? "ISRC identique" : "Non verifie ISRC"}
                    </span>
                    <span className="serato-suggestion__matches">
                      {data.sameTitle ? "titre" : ""}{data.sameTitle && (data.sameArtist || data.sameAlbum) ? " + " : ""}
                      {data.sameArtist ? "artiste" : ""}{data.sameArtist && data.sameAlbum ? " + " : ""}
                      {data.sameAlbum ? "album" : ""}
                      {!data.sameTitle && !data.sameArtist && !data.sameAlbum ? "rapprochement partiel" : ""}
                    </span>
                    {suggestion.status === "ignored" ? (
                      <button className="track-action" onClick={() => handleRestoreSuggestion(suggestion.id)}>
                        Reafficher
                      </button>
                    ) : (
                      <>
                        <button className="btn-modal-confirm" onClick={() => void handleAcceptSuggestion(suggestion)} disabled={!track}>
                          Accepter comme lien manuel
                        </button>
                        <button className="track-action" onClick={() => handleIgnoreSuggestion(suggestion.id)}>
                          Ignorer
                        </button>
                      </>
                    )}
                    <button className="track-action" onClick={() => handleOpenTidal(suggestion.tidalId)}>
                      Ouvrir TIDAL
                    </button>
                    <button className="track-action" onClick={() => void handleCopyTidalId(suggestion.tidalId)}>
                      Copier tidalId
                    </button>
                  </div>
                </article>
              );
            })}
            {suggestionReview.visible.length === 0 && (
              <p className="serato-review__empty">Aucune suggestion ne correspond aux filtres actifs.</p>
            )}
          </div>
        </section>
      )}

      {acceptedSeratoLinks.counts.total > 0 && (
        <section className="serato-review serato-review--accepted">
          <div className="serato-review__header">
            <div>
              <h3 className="serato-review__title">Liens Serato acceptes</h3>
              <p className="serato-review__warning">
                Audit local des liens Spotify -&gt; TIDAL appliques. Delier ou remplacer un lien ne modifie ni Serato ni Spotify.
              </p>
            </div>
          </div>

          <div className="serato-review__meta">
            <span>Total liens Serato : {acceptedSeratoLinks.counts.total}</span>
            <span>Manuels : {acceptedSeratoLinks.counts.manual}</span>
            <span>Non verifies : {acceptedSeratoLinks.counts.unverified}</span>
            <span>Verifies ISRC : {acceptedSeratoLinks.counts.verified}</span>
            <span>Avec BPM/Camelot : {acceptedSeratoLinks.counts.withHarmonic}</span>
            <span>Sans BPM/Camelot : {acceptedSeratoLinks.counts.withoutHarmonic}</span>
          </div>

          <div className="serato-review__controls">
            <label className="serato-review__search">
              Recherche
              <span className="serato-review__search-box">
                <input
                  value={acceptedLinkSearchQuery}
                  onChange={(event) => setAcceptedLinkSearchQuery(event.target.value)}
                  placeholder="Titre, artiste, album, ISRC, tidalId..."
                />
                {acceptedLinkSearchQuery && (
                  <button type="button" onClick={() => setAcceptedLinkSearchQuery("")} aria-label="Effacer la recherche">
                    x
                  </button>
                )}
              </span>
            </label>
            <label>
              Filtre
              <select value={acceptedLinkFilter} onChange={(event) => setAcceptedLinkFilter(event.target.value as AcceptedLinkFilter)}>
                <option value="all">Tous</option>
                <option value="manual">Manuels</option>
                <option value="unverified">Non verifies</option>
                <option value="verified">Verifies ISRC</option>
                <option value="withHarmonic">Avec BPM/Camelot</option>
                <option value="withoutHarmonic">Sans BPM/Camelot</option>
              </select>
            </label>
          </div>

          <div className="serato-review__list serato-review__list--accepted">
            {acceptedSeratoLinks.filtered.map((item) => (
              <article key={`${item.track.id}:${item.link.tidalId}`} className="serato-suggestion serato-suggestion--accepted">
                <div className="serato-suggestion__columns">
                  <div className="serato-suggestion__side">
                    <span className="serato-suggestion__label">Spotify</span>
                    <strong>{item.track.name}</strong>
                    <span>{artistLabel(item.track) || "Artiste --"}</span>
                    <span>{item.track.album?.name || "Album --"}</span>
                    <span>ISRC : {item.track.isrc || "--"}</span>
                  </div>
                  <div className="serato-suggestion__side">
                    <span className="serato-suggestion__label">TIDAL / Serato</span>
                    <strong>{item.link.tidalTitle || "Titre TIDAL --"}</strong>
                    <span>{item.link.tidalArtist || "Artiste TIDAL --"}</span>
                    <span>{item.link.tidalAlbum || "Album TIDAL --"}</span>
                    <span>tidalId : {item.link.tidalId}</span>
                    <span>BPM : {typeof item.track.bpm === "number" ? Math.round(item.track.bpm) : "--"}</span>
                    <span>Key : {item.track.musicalKey || "--"}</span>
                    <span>Camelot : {item.track.camelotKey || "--"}</span>
                  </div>
                </div>

                <div className="serato-suggestion__actions">
                  <span className={item.link.validationStatus === "linked_verified" ? "serato-suggestion__badge serato-suggestion__badge--verified" : "serato-suggestion__badge"}>
                    {linkStatusLabel(item.link.validationStatus)}
                  </span>
                  <button className="track-action" onClick={() => handleOpenTidal(item.link.tidalId)}>
                    Ouvrir TIDAL
                  </button>
                  <button className="track-action" onClick={() => void handleCopyTidalId(item.link.tidalId)}>
                    Copier tidalId
                  </button>
                  <button className="track-action" onClick={() => handleUnlinkAcceptedSeratoLink(item)}>
                    Delier
                  </button>
                  <button className="track-action" onClick={() => handleStartReplaceSeratoLink(item)}>
                    Modifier / remplacer le tidalId
                  </button>
                </div>
              </article>
            ))}
            {acceptedSeratoLinks.filtered.length === 0 && (
              <p className="serato-review__empty">Aucun lien Serato accepte ne correspond aux filtres actifs.</p>
            )}
          </div>
        </section>
      )}

      {harmonicPlan && (
        <div className="harmonic-panel">
          <span>
            {harmonicPlan.complete} morceaux avec donnees completes, {harmonicPlan.missing} sans BPM/gamme.
          </span>
          {harmonicPlan.missing > Math.max(3, Math.floor(harmonicPlan.total * 0.35)) && (
            <span>Beaucoup de donnees manquent : l'ordre sera partiel.</span>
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
              <span className="sort-track__grip">+</span>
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

      {bulkPreviewOpen && (
        <div className="modal-backdrop" onClick={() => !bulkAccepting && setBulkPreviewOpen(false)}>
          <div className="modal modal--bulk" onClick={(event) => event.stopPropagation()}>
            <h3 className="modal__title">Accepter les suggestions fortes visibles</h3>
            <p className="modal__warning">
              Ces suggestions ne sont pas verifiees par ISRC. Elles seront acceptees comme liens manuels, sauf cas rare ou un ISRC TIDAL identique prouve la correspondance.
            </p>
            <p className="modal__hint">
              {bulkStrongCandidates.length} suggestion(s) forte(s) visible(s) eligible(s). Apercu des 10 premieres :
            </p>
            <div className="bulk-preview-list">
              {bulkStrongCandidates.slice(0, 10).map(({ suggestion, track }) => (
                <div key={suggestion.id} className="bulk-preview-row">
                  <span>
                    <strong>{track?.name ?? suggestion.title}</strong> - {track ? artistLabel(track) : suggestion.artist} - {track?.album?.name ?? suggestion.album}
                  </span>
                  <span>
                    <strong>{suggestion.tidalTitle}</strong> - {suggestion.tidalArtist} - {suggestion.tidalAlbum} - {suggestion.tidalId}
                  </span>
                </div>
              ))}
            </div>
            <div className="modal__actions">
              <button type="button" className="btn-modal-cancel" onClick={() => setBulkPreviewOpen(false)} disabled={bulkAccepting}>
                Annuler
              </button>
              <button
                type="button"
                className="btn-modal-confirm"
                onClick={() => void handleConfirmBulkAcceptStrongSuggestions()}
                disabled={bulkAccepting || bulkStrongCandidates.length === 0}
              >
                {bulkAccepting
                  ? "Application..."
                  : `Confirmer l'acceptation manuelle de ${bulkStrongCandidates.length} suggestions fortes`}
              </button>
            </div>
          </div>
        </div>
      )}

      {replaceSeratoLink && (() => {
        const track = getTrack(replaceSeratoLink.trackId);
        const currentLink = track ? seratoLinks[track.id] : undefined;
        return (
          <div className="modal-backdrop" onClick={() => !replaceSeratoLink.loading && setReplaceSeratoLink(null)}>
            <form className="modal" onSubmit={(event) => void handleConfirmReplaceSeratoLink(event)} onClick={(event) => event.stopPropagation()}>
              <h3 className="modal__title">Remplacer le lien Serato</h3>
              <p className="modal__warning">
                Le remplacement verifie que le nouveau tidalId existe dans les analyses Serato locales. Il ne modifie ni Serato ni Spotify.
              </p>
              <label className="modal__field">
                <span className="modal__label">Morceau Spotify</span>
                <span className="modal__readonly">{track?.name ?? "Morceau introuvable"}</span>
              </label>
              <label className="modal__field">
                <span className="modal__label">tidalId actuel</span>
                <span className="modal__readonly">{currentLink?.tidalId ?? "--"}</span>
              </label>
              <label className="modal__field">
                <span className="modal__label">Nouveau tidalId</span>
                <input
                  className="modal__input"
                  value={replaceSeratoLink.nextTidalId}
                  onChange={(event) => setReplaceSeratoLink((state) => state ? { ...state, nextTidalId: event.target.value, error: null } : state)}
                  placeholder="Ex. 123456789"
                  autoFocus
                />
              </label>
              <p className="modal__hint">
                Le statut restera Serato manuel, sauf si un ISRC TIDAL connu est exactement identique a l'ISRC Spotify.
              </p>
              {replaceSeratoLink.error && <p className="modal__error">{replaceSeratoLink.error}</p>}
              <div className="modal__actions">
                <button type="button" className="btn-modal-cancel" onClick={() => setReplaceSeratoLink(null)} disabled={replaceSeratoLink.loading}>
                  Annuler
                </button>
                <button type="submit" className="btn-modal-confirm" disabled={replaceSeratoLink.loading || !track}>
                  {replaceSeratoLink.loading ? "Verification..." : "Verifier et remplacer"}
                </button>
              </div>
            </form>
          </div>
        );
      })()}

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
