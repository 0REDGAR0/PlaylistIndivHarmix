import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_DB_PATH = join(homedir(), "AppData", "Local", "Serato", "Library", "tidal.sqlite");
const OUTPUT_DIR = join(process.cwd(), "output");
const CATALOG_CSV = join(OUTPUT_DIR, "serato_tidal_sqlite_catalog.csv");
const TIDAL_URI_RE = /streaming:\/\/tidal\/(\d+)/i;

const HEADERS = [
  "tidalId",
  "tidalTitle",
  "tidalArtist",
  "tidalAlbum",
  "tidalYear",
  "tidalKey",
  "tidalIsrc",
  "metadataStatus",
  "source",
];

function parseArgs(argv) {
  const args = { dbPath: process.env.SERATO_TIDAL_SQLITE_PATH || DEFAULT_DB_PATH };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--db") args.dbPath = argv[++index];
  }
  return args;
}

function quoteIdentifier(identifier) {
  return `"${String(identifier).replace(/"/g, "\"\"")}"`;
}

function csvEscape(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, "\"\"")}"` : text;
}

function writeCsv(path, headers, rows) {
  const text = [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => csvEscape(row[header])).join(",")),
  ].join("\r\n");
  return writeFile(path, `${text}\r\n`, "utf8");
}

function normalizeValue(value) {
  if (value == null) return "";
  if (typeof value === "bigint") return value.toString();
  if (Buffer.isBuffer(value)) return value.toString("utf8").replace(/\0/g, "");
  if (value instanceof Uint8Array) return Buffer.from(value).toString("utf8").replace(/\0/g, "");
  return String(value);
}

function prepareRead(db, sql) {
  const statement = db.prepare(sql);
  statement.setReadBigInts(true);
  return statement;
}

function compact(value) {
  return normalizeValue(value).replace(/\s+/g, " ").trim();
}

function isUsefulText(value) {
  const text = compact(value);
  return Boolean(text)
    && !TIDAL_URI_RE.test(text)
    && !/^\d+(\.\d+)?$/.test(text)
    && !/^(audio|video|true|false)$/i.test(text);
}

function findTidalId(row) {
  for (const value of Object.values(row)) {
    const match = normalizeValue(value).match(TIDAL_URI_RE);
    if (match?.[1]) return match[1];
  }
  return "";
}

function findByColumnName(row, includeTerms, excludeTerms = []) {
  for (const [column, rawValue] of Object.entries(row)) {
    const lowerColumn = column.toLowerCase();
    if (!includeTerms.some((term) => lowerColumn.includes(term))) continue;
    if (excludeTerms.some((term) => lowerColumn.includes(term))) continue;
    const value = compact(rawValue);
    if (isUsefulText(value)) return value;
  }
  return "";
}

function findYear(row) {
  const byColumn = findByColumnName(row, ["year"]);
  const candidates = byColumn ? [byColumn] : Object.values(row).map(compact);
  for (const value of candidates) {
    const match = value.match(/\b(19|20)\d{2}\b/);
    if (match) return match[0];
  }
  return "";
}

function findKey(row) {
  const byColumn = findByColumnName(row, ["key"]);
  if (byColumn) return byColumn;
  const values = Object.values(row).map(compact);
  return values.find((value) => /^[A-G](#|b)?m?$/i.test(value) || /^\d{1,2}[AB]$/i.test(value)) ?? "";
}

function findIsrc(row) {
  const byColumn = findByColumnName(row, ["isrc"]);
  if (byColumn) return byColumn.toUpperCase();
  for (const value of Object.values(row)) {
    const match = compact(value).match(/\b[A-Z]{2}[A-Z0-9]{3}\d{7}\b/i);
    if (match) return match[0].toUpperCase();
  }
  return "";
}

function inferFromUriNeighborhood(row) {
  const values = Object.values(row).map(compact);
  const uriIndex = values.findIndex((value) => TIDAL_URI_RE.test(value));
  if (uriIndex < 0) return {};

  const afterUri = values.slice(uriIndex + 1).filter(isUsefulText);
  const [artist, title, album, year, key] = afterUri;
  return {
    tidalArtist: artist ?? "",
    tidalTitle: title ?? "",
    tidalAlbum: album ?? "",
    tidalYear: year?.match(/\b(19|20)\d{2}\b/)?.[0] ?? "",
    tidalKey: key ?? "",
  };
}

function extractCatalogRow(row, tableName) {
  const tidalId = findTidalId(row);
  if (!tidalId) return null;

  const inferred = inferFromUriNeighborhood(row);
  const tidalTitle = findByColumnName(row, ["title", "name", "song"], ["artist", "album", "uri", "url", "file", "sample", "bit", "rate", "track_number"]) || inferred.tidalTitle;
  const tidalArtist = findByColumnName(row, ["artist", "performer", "creator"], ["album"]) || inferred.tidalArtist;
  const tidalAlbum = findByColumnName(row, ["album", "release"], ["artist"]) || inferred.tidalAlbum;
  const tidalYear = findYear(row) || inferred.tidalYear;
  const tidalKey = findKey(row) || inferred.tidalKey;
  const tidalIsrc = findIsrc(row);

  return {
    tidalId,
    tidalTitle,
    tidalArtist,
    tidalAlbum,
    tidalYear,
    tidalKey,
    tidalIsrc,
    metadataStatus: "local_metadata",
    source: `serato_tidal_sqlite:${tableName}`,
  };
}

function mergeRow(existing, next) {
  if (!existing) return next;
  return {
    tidalId: existing.tidalId,
    tidalTitle: existing.tidalTitle || next.tidalTitle,
    tidalArtist: existing.tidalArtist || next.tidalArtist,
    tidalAlbum: existing.tidalAlbum || next.tidalAlbum,
    tidalYear: existing.tidalYear || next.tidalYear,
    tidalKey: existing.tidalKey || next.tidalKey,
    tidalIsrc: existing.tidalIsrc || next.tidalIsrc,
    metadataStatus: "local_metadata",
    source: existing.source.includes(next.source) ? existing.source : `${existing.source};${next.source}`,
  };
}

function getTables(db) {
  return db
    .prepare("SELECT name FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(args.dbPath)) {
    throw new Error(`tidal.sqlite not found: ${args.dbPath}`);
  }

  const db = new DatabaseSync(args.dbPath, { readOnly: true });
  db.enableDefensive(true);
  db.exec("PRAGMA query_only = ON");

  const byTidalId = new Map();
  const tables = getTables(db);
  for (const tableName of tables) {
    let statement;
    try {
      statement = prepareRead(db, `SELECT * FROM ${quoteIdentifier(tableName)}`);
    } catch {
      continue;
    }

    for (const row of statement.iterate()) {
      const catalogRow = extractCatalogRow(row, tableName);
      if (!catalogRow) continue;
      byTidalId.set(catalogRow.tidalId, mergeRow(byTidalId.get(catalogRow.tidalId), catalogRow));
    }
  }

  db.close();

  const rows = Array.from(byTidalId.values()).sort((a, b) => Number(a.tidalId) - Number(b.tidalId));
  await mkdir(OUTPUT_DIR, { recursive: true });
  await writeCsv(CATALOG_CSV, HEADERS, rows);

  const withIsrc = rows.filter((row) => row.tidalIsrc).length;
  console.log(`Read ${tables.length} tables/views from ${args.dbPath}`);
  console.log(`Catalog rows: ${rows.length}`);
  console.log(`Rows with TIDAL ISRC: ${withIsrc}`);
  console.log(`Wrote ${CATALOG_CSV}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
