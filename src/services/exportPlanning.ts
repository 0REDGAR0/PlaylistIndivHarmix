import type { SpotifyTrack } from "../spotify/api";

export interface TrackChain {
  id: string;
  name?: string;
  trackIds: string[];
}

export type ExportUnit =
  | {
      id: string;
      type: "track";
      trackIds: string[];
      tracks: SpotifyTrack[];
    }
  | {
      id: string;
      type: "chain";
      chainId: string;
      name?: string;
      trackIds: string[];
      tracks: SpotifyTrack[];
    };

export interface HarmonicOrderAnalysis {
  units: ExportUnit[];
  completeCount: number;
  missingCount: number;
}

function hasHarmonicData(track: SpotifyTrack): boolean {
  return typeof track.bpm === "number" && !!track.camelotKey;
}

function parseCamelot(camelotKey?: string): { number: number; mode: "A" | "B" } | null {
  const match = camelotKey?.trim().toUpperCase().match(/^(\d{1,2})(A|B)$/);
  if (!match) return null;

  const number = Number.parseInt(match[1], 10);
  if (number < 1 || number > 12) return null;

  return { number, mode: match[2] as "A" | "B" };
}

function isAdjacentCamelot(a: number, b: number): boolean {
  return Math.abs(a - b) === 1 || Math.abs(a - b) === 11;
}

export function scoreTrackTransition(from?: SpotifyTrack, to?: SpotifyTrack): number {
  if (!from || !to) return 0;

  let score = 0;

  if (typeof from.bpm === "number" && typeof to.bpm === "number") {
    const diff = Math.abs(from.bpm - to.bpm);
    score += Math.max(0, 35 - diff * 4);
  } else {
    score -= 10;
  }

  const fromCamelot = parseCamelot(from.camelotKey);
  const toCamelot = parseCamelot(to.camelotKey);

  if (!fromCamelot || !toCamelot) {
    score -= 10;
  } else if (fromCamelot.number === toCamelot.number && fromCamelot.mode === toCamelot.mode) {
    score += 60;
  } else if (fromCamelot.mode === toCamelot.mode && isAdjacentCamelot(fromCamelot.number, toCamelot.number)) {
    score += 42;
  } else if (fromCamelot.number === toCamelot.number) {
    score += 25;
  }

  return score;
}

export function buildExportUnits(
  orderedIds: string[],
  trackMap: Map<string, SpotifyTrack>,
  chains: TrackChain[],
): ExportUnit[] {
  const units: ExportUnit[] = [];
  const exportedIds = new Set<string>();
  const chainByTrack = new Map<string, TrackChain>();

  for (const chain of chains) {
    for (const trackId of chain.trackIds) {
      chainByTrack.set(trackId, chain);
    }
  }

  for (const trackId of orderedIds) {
    if (exportedIds.has(trackId)) continue;

    const chain = chainByTrack.get(trackId);
    if (chain) {
      const tracks = chain.trackIds
        .map((id) => trackMap.get(id))
        .filter((track): track is SpotifyTrack => track !== undefined);

      for (const id of chain.trackIds) exportedIds.add(id);

      if (tracks.length > 0) {
        units.push({
          id: `chain:${chain.id}`,
          type: "chain",
          chainId: chain.id,
          name: chain.name,
          trackIds: tracks.map((track) => track.id),
          tracks,
        });
      }
      continue;
    }

    const track = trackMap.get(trackId);
    if (!track) continue;

    exportedIds.add(trackId);
    units.push({
      id: `track:${track.id}`,
      type: "track",
      trackIds: [track.id],
      tracks: [track],
    });
  }

  return units;
}

export function flattenExportUnits(units: ExportUnit[]): SpotifyTrack[] {
  const seen = new Set<string>();
  const tracks: SpotifyTrack[] = [];

  for (const unit of units) {
    for (const track of unit.tracks) {
      if (seen.has(track.id)) continue;
      seen.add(track.id);
      tracks.push(track);
    }
  }

  return tracks;
}

export function analyzeHarmonicOrder(units: ExportUnit[]): HarmonicOrderAnalysis {
  const missing = units.flatMap((unit) => unit.tracks).filter((track) => !hasHarmonicData(track));
  const complete = units.flatMap((unit) => unit.tracks).filter(hasHarmonicData);
  return {
    units,
    completeCount: complete.length,
    missingCount: missing.length,
  };
}

export function orderUnitsHarmonically(units: ExportUnit[]): ExportUnit[] {
  if (units.length <= 2) return units;

  const completeUnits = units.filter((unit) => {
    const first = unit.tracks[0];
    const last = unit.tracks[unit.tracks.length - 1];
    return hasHarmonicData(first) && hasHarmonicData(last);
  });
  const incompleteUnits = units.filter((unit) => !completeUnits.includes(unit));

  if (completeUnits.length <= 2) return [...completeUnits, ...incompleteUnits];

  const remaining = completeUnits.slice(1);
  const ordered = [completeUnits[0]];

  while (remaining.length > 0) {
    const current = ordered[ordered.length - 1];
    const currentLast = current.tracks[current.tracks.length - 1];
    let bestIndex = 0;
    let bestScore = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < remaining.length; i += 1) {
      const candidate = remaining[i];
      const candidateFirst = candidate.tracks[0];
      const score = scoreTrackTransition(currentLast, candidateFirst);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }

    ordered.push(remaining.splice(bestIndex, 1)[0]);
  }

  return [...ordered, ...incompleteUnits];
}
