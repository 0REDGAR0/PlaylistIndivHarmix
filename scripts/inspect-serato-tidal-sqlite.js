import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_DB_PATH = join(homedir(), "AppData", "Local", "Serato", "Library", "tidal.sqlite");
const OUTPUT_DIR = join(process.cwd(), "output");
const REPORT_PATH = join(OUTPUT_DIR, "serato_tidal_sqlite_inspection.txt");
const SEARCH_TERMS = ["streaming://tidal/", "100320317", "Asalto", "JUL", "La zone en personne"];
const MAX_SAMPLE_ROWS = 5;
const MAX_MATCHES_PER_TERM = 25;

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

function compact(value, maxLength = 180) {
  const text = normalizeValue(value).replace(/\s+/g, " ").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

function formatRow(row) {
  return Object.entries(row)
    .map(([key, value]) => `${key}=${JSON.stringify(compact(value))}`)
    .join(" | ");
}

function getTables(db) {
  return db
    .prepare("SELECT name, type FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all();
}

function getColumns(db, tableName) {
  return prepareRead(db, `PRAGMA table_info(${quoteIdentifier(tableName)})`).all();
}

function countRows(db, tableName) {
  try {
    return normalizeValue(prepareRead(db, `SELECT COUNT(*) AS count FROM ${quoteIdentifier(tableName)}`).get().count);
  } catch {
    return "unknown";
  }
}

function sampleRows(db, tableName) {
  try {
    return prepareRead(db, `SELECT * FROM ${quoteIdentifier(tableName)} LIMIT ${MAX_SAMPLE_ROWS}`).all();
  } catch {
    return [];
  }
}

function rowContains(row, term) {
  const needle = term.toLowerCase();
  return Object.values(row).some((value) => normalizeValue(value).toLowerCase().includes(needle));
}

function findMatches(db, tableName, terms, matchesByTerm) {
  let statement;
  try {
    statement = prepareRead(db, `SELECT * FROM ${quoteIdentifier(tableName)}`);
  } catch {
    return;
  }

  for (const row of statement.iterate()) {
    for (const term of terms) {
      const matches = matchesByTerm.get(term);
      if (matches.length >= MAX_MATCHES_PER_TERM) continue;
      if (rowContains(row, term)) {
        matches.push({ tableName, row });
      }
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(args.dbPath)) {
    throw new Error(`tidal.sqlite not found: ${args.dbPath}`);
  }

  await mkdir(OUTPUT_DIR, { recursive: true });
  const db = new DatabaseSync(args.dbPath, { readOnly: true });
  db.enableDefensive(true);
  db.exec("PRAGMA query_only = ON");

  const lines = [];
  lines.push("Serato TIDAL SQLite inspection");
  lines.push(`Database: ${args.dbPath}`);
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push("");

  const tables = getTables(db);
  lines.push(`Tables/views: ${tables.length}`);
  for (const table of tables) {
    lines.push("");
    lines.push(`## ${table.type}: ${table.name}`);
    lines.push(`Rows: ${countRows(db, table.name)}`);
    const columns = getColumns(db, table.name);
    lines.push("Columns:");
    for (const column of columns) {
      lines.push(`- ${column.name} (${column.type || "unknown"})`);
    }
    lines.push("Sample rows:");
    const samples = sampleRows(db, table.name);
    if (samples.length === 0) {
      lines.push("- <none>");
    } else {
      samples.forEach((row, index) => lines.push(`- [${index}] ${formatRow(row)}`));
    }
  }

  const matchesByTerm = new Map(SEARCH_TERMS.map((term) => [term, []]));
  for (const table of tables) {
    findMatches(db, table.name, SEARCH_TERMS, matchesByTerm);
  }

  lines.push("");
  lines.push("## Search matches");
  for (const term of SEARCH_TERMS) {
    const matches = matchesByTerm.get(term);
    lines.push("");
    lines.push(`### ${term}`);
    if (matches.length === 0) {
      lines.push("- <none>");
      continue;
    }
    for (const match of matches) {
      lines.push(`- table=${match.tableName} ${formatRow(match.row)}`);
    }
  }

  db.close();
  await writeFile(REPORT_PATH, `${lines.join("\r\n")}\r\n`, "utf8");
  console.log(`Wrote ${REPORT_PATH}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
