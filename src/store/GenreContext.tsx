import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { SpotifyTrack } from "../spotify/api";
import {
  analyzeHarmonicOrder,
  buildExportUnits,
  flattenExportUnits,
  orderUnitsHarmonically,
  type TrackChain,
} from "../services/exportPlanning";

// ---------------------------------------------------------------------------
// Palette (8 vivid colors harmonious with the amber theme)
// ---------------------------------------------------------------------------

export const FOLDER_COLORS = [
  "#f0a830", // amber (accent)
  "#e05555", // coral red
  "#5b8def", // sky blue
  "#45c478", // emerald
  "#c45bef", // violet
  "#ef8b5b", // tangerine
  "#5bc4c4", // teal
  "#ef5ba0", // pink
] as const;

export type FolderColor = (typeof FOLDER_COLORS)[number];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface GenreFolder {
  id: string;
  name: string;
  color: FolderColor;
  trackIds: string[];
}

interface GenreState {
  /** All tracks keyed by id for O(1) lookup */
  trackMap: Map<string, SpotifyTrack>;
  /** Ordered list of unclassified track IDs */
  unclassified: string[];
  /** User-created genre folders */
  folders: GenreFolder[];
  /** Fixed ordered chains of linked tracks */
  chains: TrackChain[];
  /** Initialize from an imported playlist */
  initFromTracks: (tracks: SpotifyTrack[]) => void;
  /** Create a new folder */
  createFolder: (name: string, color: FolderColor) => string;
  /** Delete a folder — its tracks return to unclassified */
  deleteFolder: (folderId: string) => void;
  /** Move a track to a folder (removes from current location) */
  moveTrackToFolder: (trackId: string, folderId: string) => void;
  /** Move a track back to unclassified */
  moveTrackToUnclassified: (trackId: string) => void;
  /** Reorder within a folder */
  reorderInFolder: (folderId: string, activeTrackId: string, overTrackId: string) => void;
  /** Reorder within unclassified */
  reorderUnclassified: (activeTrackId: string, overTrackId: string) => void;
  /** Get track object by id */
  getTrack: (id: string) => SpotifyTrack | undefined;
  /** Update manually provided BPM/key data */
  updateTrackHarmonicData: (
    trackId: string,
    data: Pick<
      SpotifyTrack,
      "bpm" | "musicalKey" | "camelotKey" | "harmonicSource" | "harmonicConfidence" | "harmonicStatus"
    >,
  ) => void;
  /** Create a fixed ordered chain */
  createChain: (trackIds: string[], name?: string) => string | null;
  /** Add a track at the end of an existing chain */
  addTrackToChain: (trackId: string, chainId: string) => void;
  /** Remove a track from its chain */
  removeTrackFromChain: (trackId: string) => void;
  /** Delete a chain without deleting tracks */
  deleteChain: (chainId: string) => void;
  /** Find the chain for one track */
  getChainForTrack: (trackId: string) => TrackChain | undefined;
  /** Current export order: folders first, then unclassified */
  getExportTracks: () => SpotifyTrack[];
  /** Count tracks missing harmonic data in the current export order */
  getHarmonicMissingCount: () => number;
  /** Apply a simple harmonic order to folders and unclassified */
  prepareHarmonicOrder: () => void;
  /** Whether genre sorting has been initialized */
  initialized: boolean;
  /** Reset everything */
  reset: () => void;
}

const STORAGE_KEY = "segue_genre_state";

const GenreContext = createContext<GenreState | null>(null);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function generateId(): string {
  return crypto.randomUUID();
}

function findChainForTrack(trackId: string, chains: TrackChain[]): TrackChain | undefined {
  return chains.find((chain) => chain.trackIds.includes(trackId));
}

function uniqueTrackIds(trackIds: string[]): string[] {
  return Array.from(new Set(trackIds));
}

function moveTrackOrChain(ids: string[], activeTrackId: string, overTrackId: string, chains: TrackChain[]): string[] {
  if (activeTrackId === overTrackId) return ids;

  const chain = findChainForTrack(activeTrackId, chains);
  const blockIds = chain
    ? chain.trackIds.filter((trackId) => ids.includes(trackId))
    : [activeTrackId];

  if (blockIds.length === 0) return ids;

  const withoutBlock = ids.filter((trackId) => !blockIds.includes(trackId));
  const targetIndex = withoutBlock.indexOf(overTrackId);
  if (targetIndex === -1) return ids;

  return [
    ...withoutBlock.slice(0, targetIndex),
    ...blockIds,
    ...withoutBlock.slice(targetIndex),
  ];
}

interface PersistedState {
  tracks: SpotifyTrack[];
  unclassified: string[];
  folders: GenreFolder[];
  chains?: TrackChain[];
}

function saveToSession(
  tracks: Map<string, SpotifyTrack>,
  unclassified: string[],
  folders: GenreFolder[],
  chains: TrackChain[],
) {
  const data: PersistedState = {
    tracks: Array.from(tracks.values()),
    unclassified,
    folders,
    chains,
  };
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // storage full — non-critical
  }
}

function loadFromSession(): PersistedState | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function GenreProvider({ children }: { children: ReactNode }) {
  const [trackMap, setTrackMap] = useState<Map<string, SpotifyTrack>>(() => {
    const saved = loadFromSession();
    if (saved) {
      const map = new Map<string, SpotifyTrack>();
      saved.tracks.forEach((t) => map.set(t.id, t));
      return map;
    }
    return new Map();
  });

  const [unclassified, setUnclassified] = useState<string[]>(() => {
    const saved = loadFromSession();
    return saved?.unclassified ?? [];
  });

  const [folders, setFolders] = useState<GenreFolder[]>(() => {
    const saved = loadFromSession();
    return saved?.folders ?? [];
  });

  const [chains, setChains] = useState<TrackChain[]>(() => {
    const saved = loadFromSession();
    return saved?.chains ?? [];
  });

  const initialized = trackMap.size > 0;

  // Persist on every change
  const trackMapRef = useRef(trackMap);
  const unclassifiedRef = useRef(unclassified);
  const foldersRef = useRef(folders);
  const chainsRef = useRef(chains);
  trackMapRef.current = trackMap;
  unclassifiedRef.current = unclassified;
  foldersRef.current = folders;
  chainsRef.current = chains;

  useEffect(() => {
    if (initialized) {
      saveToSession(trackMap, unclassified, folders, chains);
    }
  }, [trackMap, unclassified, folders, chains, initialized]);

  const initFromTracks = useCallback((tracks: SpotifyTrack[]) => {
    const map = new Map<string, SpotifyTrack>();
    const ids: string[] = [];
    for (const t of tracks) {
      const existing = trackMapRef.current.get(t.id);
      map.set(t.id, {
        ...t,
        bpm: existing?.bpm,
        musicalKey: existing?.musicalKey,
        camelotKey: existing?.camelotKey,
        harmonicSource: existing?.harmonicSource ?? "unknown",
        harmonicConfidence: existing?.harmonicConfidence,
        harmonicStatus: existing?.harmonicStatus ?? "missing",
      });
      ids.push(t.id);
    }
    setTrackMap(map);
    setUnclassified(ids);
    setFolders([]);
    setChains((prev) =>
      prev
        .map((chain) => ({ ...chain, trackIds: chain.trackIds.filter((trackId) => map.has(trackId)) }))
        .filter((chain) => chain.trackIds.length >= 2),
    );
  }, []);

  const createFolder = useCallback((name: string, color: FolderColor): string => {
    const id = generateId();
    setFolders((prev) => [...prev, { id, name, color, trackIds: [] }]);
    return id;
  }, []);

  const deleteFolder = useCallback((folderId: string) => {
    setFolders((prev) => {
      const folder = prev.find((f) => f.id === folderId);
      if (folder && folder.trackIds.length > 0) {
        // Return tracks to unclassified
        setUnclassified((u) => [...u, ...folder.trackIds]);
      }
      return prev.filter((f) => f.id !== folderId);
    });
  }, []);

  const removeTrackFromCurrentLocation = useCallback((trackId: string) => {
    const chain = findChainForTrack(trackId, chainsRef.current);
    const idsToRemove = chain?.trackIds ?? [trackId];
    setUnclassified((prev) => {
      if (idsToRemove.some((id) => prev.includes(id))) {
        return prev.filter((id) => !idsToRemove.includes(id));
      }
      return prev;
    });
    setFolders((prev) =>
      prev.map((f) =>
        idsToRemove.some((id) => f.trackIds.includes(id))
          ? { ...f, trackIds: f.trackIds.filter((id) => !idsToRemove.includes(id)) }
          : f,
      ),
    );
  }, []);

  const moveTrackToFolder = useCallback(
    (trackId: string, folderId: string) => {
      const chain = findChainForTrack(trackId, chainsRef.current);
      const idsToMove = chain?.trackIds ?? [trackId];
      removeTrackFromCurrentLocation(trackId);
      setFolders((prev) =>
        prev.map((f) =>
          f.id === folderId ? { ...f, trackIds: [...f.trackIds, ...idsToMove] } : f,
        ),
      );
    },
    [removeTrackFromCurrentLocation],
  );

  const moveTrackToUnclassified = useCallback(
    (trackId: string) => {
      const chain = findChainForTrack(trackId, chainsRef.current);
      const idsToMove = chain?.trackIds ?? [trackId];
      removeTrackFromCurrentLocation(trackId);
      setUnclassified((prev) => [...prev, ...idsToMove]);
    },
    [removeTrackFromCurrentLocation],
  );

  const reorderInFolder = useCallback(
    (folderId: string, activeTrackId: string, overTrackId: string) => {
      setFolders((prev) =>
        prev.map((f) =>
          f.id === folderId
            ? { ...f, trackIds: moveTrackOrChain(f.trackIds, activeTrackId, overTrackId, chainsRef.current) }
            : f,
        ),
      );
    },
    [],
  );

  const reorderUnclassified = useCallback(
    (activeTrackId: string, overTrackId: string) => {
      setUnclassified((prev) => moveTrackOrChain(prev, activeTrackId, overTrackId, chainsRef.current));
    },
    [],
  );

  const getTrack = useCallback(
    (id: string) => trackMapRef.current.get(id),
    [],
  );

  const updateTrackHarmonicData = useCallback<GenreState["updateTrackHarmonicData"]>((trackId, data) => {
    setTrackMap((prev) => {
      const track = prev.get(trackId);
      if (!track) return prev;

      const next = new Map(prev);
      next.set(trackId, { ...track, ...data });
      return next;
    });
  }, []);

  const createChain = useCallback((trackIds: string[], name?: string): string | null => {
    const ids = uniqueTrackIds(trackIds).filter((trackId) => trackMapRef.current.has(trackId));
    if (ids.length < 2) return null;

    const chainId = generateId();
    setChains((prev) => {
      const cleaned = prev
        .map((chain) => ({
          ...chain,
          trackIds: chain.trackIds.filter((trackId) => !ids.includes(trackId)),
        }))
        .filter((chain) => chain.trackIds.length >= 2);

      return [
        ...cleaned,
        {
          id: chainId,
          name: name?.trim() || undefined,
          trackIds: ids,
        },
      ];
    });

    return chainId;
  }, []);

  const addTrackToChain = useCallback((trackId: string, chainId: string) => {
    if (!trackMapRef.current.has(trackId)) return;

    setChains((prev) => {
      const cleaned = prev
        .map((chain) => ({
          ...chain,
          trackIds: chain.id === chainId
            ? chain.trackIds
            : chain.trackIds.filter((id) => id !== trackId),
        }))
        .filter((chain) => chain.id === chainId || chain.trackIds.length >= 2);

      return cleaned.map((chain) =>
        chain.id === chainId && !chain.trackIds.includes(trackId)
          ? { ...chain, trackIds: [...chain.trackIds, trackId] }
          : chain,
      );
    });
  }, []);

  const removeTrackFromChain = useCallback((trackId: string) => {
    setChains((prev) =>
      prev
        .map((chain) => ({ ...chain, trackIds: chain.trackIds.filter((id) => id !== trackId) }))
        .filter((chain) => chain.trackIds.length >= 2),
    );
  }, []);

  const deleteChain = useCallback((chainId: string) => {
    setChains((prev) => prev.filter((chain) => chain.id !== chainId));
  }, []);

  const getChainForTrack = useCallback((trackId: string) => findChainForTrack(trackId, chainsRef.current), []);

  const getExportTracks = useCallback(() => {
    const orderedIds = [
      ...foldersRef.current.flatMap((folder) => folder.trackIds),
      ...unclassifiedRef.current,
    ];

    return flattenExportUnits(buildExportUnits(orderedIds, trackMapRef.current, chainsRef.current));
  }, []);

  const getHarmonicMissingCount = useCallback(() => {
    const units = buildExportUnits(
      [...foldersRef.current.flatMap((folder) => folder.trackIds), ...unclassifiedRef.current],
      trackMapRef.current,
      chainsRef.current,
    );
    return analyzeHarmonicOrder(units).missingCount;
  }, []);

  const prepareHarmonicOrder = useCallback(() => {
    setFolders((prev) =>
      prev.map((folder) => {
        const units = buildExportUnits(folder.trackIds, trackMapRef.current, chainsRef.current);
        return {
          ...folder,
          trackIds: flattenExportUnits(orderUnitsHarmonically(units)).map((track) => track.id),
        };
      }),
    );
  }, []);

  const reset = useCallback(() => {
    setTrackMap(new Map());
    setUnclassified([]);
    setFolders([]);
    setChains([]);
    sessionStorage.removeItem(STORAGE_KEY);
  }, []);

  return (
    <GenreContext.Provider
      value={{
        trackMap,
        unclassified,
        folders,
        chains,
        initFromTracks,
        createFolder,
        deleteFolder,
        moveTrackToFolder,
        moveTrackToUnclassified,
        reorderInFolder,
        reorderUnclassified,
        getTrack,
        updateTrackHarmonicData,
        createChain,
        addTrackToChain,
        removeTrackFromChain,
        deleteChain,
        getChainForTrack,
        getExportTracks,
        getHarmonicMissingCount,
        prepareHarmonicOrder,
        initialized,
        reset,
      }}
    >
      {children}
    </GenreContext.Provider>
  );
}

export function useGenre(): GenreState {
  const ctx = useContext(GenreContext);
  if (!ctx) throw new Error("useGenre must be used within GenreProvider");
  return ctx;
}
