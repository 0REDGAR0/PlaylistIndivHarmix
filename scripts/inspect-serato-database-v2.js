import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

const MARKERS = ["otrk", "ttyp", "3pfil", "3tsng", "ktbpm", "tkey", "tadd", "ulbl", "utme"];
const WINDOW_SIZE = 192;

const defaultCandidates = [
  join(homedir(), "Music", "_Serato_", "database V2"),
  join(homedir(), "Music_Serato_", "database V2"),
];

const databasePath =
  process.env.SERATO_DATABASE_V2_PATH
  || defaultCandidates.find((candidate) => existsSync(candidate))
  || defaultCandidates[0];

const outputPath =
  process.env.SERATO_DATABASE_V2_INSPECTION_OUT
  || join(homedir(), "Downloads", "serato_database_v2_inspection.txt");

function toHex(buffer) {
  return Array.from(buffer)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join(" ");
}

function toAscii(buffer) {
  return Array.from(buffer)
    .map((byte) => (byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : "."))
    .join("");
}

function findMarkerOffsets(buffer, marker) {
  const markerBytes = Buffer.from(marker, "ascii");
  const offsets = [];
  let offset = buffer.indexOf(markerBytes, 0);
  while (offset !== -1) {
    offsets.push(offset);
    offset = buffer.indexOf(markerBytes, offset + 1);
  }
  return offsets;
}

async function main() {
  const database = await readFile(databasePath);
  const report = [];

  report.push("Serato database V2 inspection");
  report.push(`Database path: ${databasePath}`);
  report.push(`Output path: ${outputPath}`);
  report.push(`File size: ${database.length} bytes`);
  report.push(`Window size: ${WINDOW_SIZE} bytes before/after marker`);
  report.push("");
  report.push("Strategy goal:");
  report.push("- Find whether database V2 contains a decodable relation between TIDAL IDs, title/artist, BPM, and key.");
  report.push("- This script is read-only for Serato files.");
  report.push("");

  for (const marker of MARKERS) {
    const offsets = findMarkerOffsets(database, marker);
    report.push(`## Marker ${marker}`);
    report.push(`Occurrences: ${offsets.length}`);

    offsets.slice(0, 25).forEach((offset, index) => {
      const start = Math.max(0, offset - WINDOW_SIZE);
      const end = Math.min(database.length, offset + marker.length + WINDOW_SIZE);
      const window = database.subarray(start, end);
      report.push("");
      report.push(`Occurrence ${index + 1} at byte ${offset}`);
      report.push(`Range ${start}-${end}`);
      report.push("ASCII:");
      report.push(toAscii(window));
      report.push("HEX:");
      report.push(toHex(window));
    });

    if (offsets.length > 25) {
      report.push("");
      report.push(`Skipped ${offsets.length - 25} additional occurrences for marker ${marker}.`);
    }
    report.push("");
  }

  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, report.join("\n"), "utf8");
  console.log(`Wrote ${outputPath}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
