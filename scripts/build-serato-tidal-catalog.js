import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { homedir } from "node:os";

const DEFAULT_DELAY_MS = 750;
const DEFAULT_TIMEOUT_MS = 12000;
const CACHE_PATH = join(process.cwd(), ".cache", "serato-tidal-catalog-cache.json");
const OUTPUT_DIR = join(process.cwd(), "output");
const CATALOG_CSV = join(OUTPUT_DIR, "serato_tidal_catalog.csv");
const ERRORS_CSV = join(OUTPUT_DIR, "serato_tidal_catalog_errors.csv");

const METADATA_DIR_CANDIDATES = [
  process.env.SERATO_TIDAL_METADATA_DIR,
  join(homedir(), "Music", "_Serato_", "Metadata", "Tidal"),
  join(homedir(), "Music_Serato_", "Metadata", "Tidal"),
].filter(Boolean);

function parseArgs(argv) {
  const args = {
    start: 0,
    limit: undefined,
    force: false,
    delay: DEFAULT_DELAY_MS,
    timeout: DEFAULT_TIMEOUT_MS,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--force") args.force = true;
    else if (arg === "--start") args.start = Number.parseInt(argv[++i] ?? "0", 10);
    else if (arg === "--limit") args.limit = Number.parseInt(argv[++i] ?? "", 10);
    else if (arg === "--delay") args.delay = Number.parseInt(argv[++i] ?? String(DEFAULT_DELAY_MS), 10);
    else if (arg === "--timeout") args.timeout = Number.parseInt(argv[++i] ?? String(DEFAULT_TIMEOUT_MS), 10);
  }

  args.start = Number.isFinite(args.start) && args.start > 0 ? args.start : 0;
  args.limit = Number.isFinite(args.limit) && args.limit > 0 ? args.limit : undefined;
  args.delay = Number.isFinite(args.delay) && args.delay >= 0 ? args.delay : DEFAULT_DELAY_MS;
  args.timeout = Number.isFinite(args.timeout) && args.timeout > 0 ? args.timeout : DEFAULT_TIMEOUT_MS;
  return args;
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findMetadataDir() {
  const found = METADATA_DIR_CANDIDATES.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(`Serato TIDAL metadata directory not found. Tried: ${METADATA_DIR_CANDIDATES.join(" | ")}`);
  }
  return found;
}

async function listTidalIds(metadataDir) {
  const entries = await readdir(metadataDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".xml"))
    .map((entry) => basename(entry.name, ".xml"))
    .sort((a, b) => Number(a) - Number(b));
}

async function readCache() {
  try {
    return JSON.parse(await readFile(CACHE_PATH, "utf8"));
  } catch {
    return {};
  }
}

async function writeCache(cache) {
  await mkdir(join(process.cwd(), ".cache"), { recursive: true });
  await writeFile(CACHE_PATH, JSON.stringify(cache, null, 2), "utf8");
}

function extractJsonLd(html) {
  const matches = Array.from(html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi));
  for (const match of matches) {
    try {
      const data = JSON.parse(match[1].trim());
      const items = Array.isArray(data) ? data : [data];
      const music = items.find((item) => {
        const type = Array.isArray(item?.["@type"]) ? item["@type"].join(" ") : item?.["@type"];
        return String(type ?? "").toLowerCase().includes("music");
      }) ?? items[0];
      if (music) return music;
    } catch {
      // Try next JSON-LD block.
    }
  }
  return null;
}

function extractMeta(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`, "i"),
    new RegExp(`<meta[^>]+name=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`, "i"),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeHtml(match[1]);
  }
  return undefined;
}

function decodeHtml(value) {
  return String(value)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function compact(value) {
  return value ? String(value).replace(/\s+/g, " ").trim() : undefined;
}

function findIsrc(html) {
  const labeled = html.match(/(?:isrc|ISRC)["'\s:=>-]{1,20}([A-Z]{2}[A-Z0-9]{3}\d{7})/);
  if (labeled?.[1]) return labeled[1].toUpperCase();
  return undefined;
}

function parseTitleArtistAlbumFromText(text) {
  const clean = compact(text);
  if (!clean) return {};
  const withoutTidal = clean.replace(/\s*\|\s*TIDAL\s*$/i, "");
  const [titlePart, rest] = withoutTidal.split(/\s+by\s+/i);
  if (!rest) return { tidalTitle: withoutTidal };
  const [artistPart, albumPart] = rest.split(/\s+on\s+/i);
  return {
    tidalTitle: compact(titlePart),
    tidalArtist: compact(artistPart),
    tidalAlbum: compact(albumPart),
  };
}

function normalizeArtist(value) {
  if (Array.isArray(value)) {
    return value
      .map((item) => item?.name ?? item)
      .filter(Boolean)
      .join("; ");
  }
  return value?.name ?? value;
}

function extractMetadata(html) {
  const jsonLd = extractJsonLd(html);
  const fromJson = jsonLd ? {
    tidalTitle: compact(jsonLd.name),
    tidalArtist: compact(normalizeArtist(jsonLd.byArtist ?? jsonLd.artist)),
    tidalAlbum: compact(jsonLd.inAlbum?.name ?? jsonLd.album?.name),
    tidalIsrc: compact(jsonLd.isrcCode ?? jsonLd.isrc)?.toUpperCase(),
  } : {};

  const ogTitle = extractMeta(html, "og:title") ?? extractMeta(html, "twitter:title");
  const ogDescription = extractMeta(html, "og:description") ?? extractMeta(html, "description");
  const fromMetaTitle = parseTitleArtistAlbumFromText(ogTitle ?? "");
  const fromMetaDescription = parseTitleArtistAlbumFromText(ogDescription ?? "");

  const tidalIsrc = fromJson.tidalIsrc ?? findIsrc(html);
  const result = {
    tidalTitle: fromJson.tidalTitle ?? fromMetaTitle.tidalTitle ?? fromMetaDescription.tidalTitle,
    tidalArtist: fromJson.tidalArtist ?? fromMetaTitle.tidalArtist ?? fromMetaDescription.tidalArtist,
    tidalAlbum: fromJson.tidalAlbum ?? fromMetaTitle.tidalAlbum ?? fromMetaDescription.tidalAlbum,
    tidalIsrc,
  };

  if (result.tidalTitle?.toLowerCase() === "tidal" && !result.tidalArtist && !result.tidalAlbum && !result.tidalIsrc) {
    result.tidalTitle = undefined;
  }

  return result;
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "PlaylistIndivHarmix local metadata diagnostic",
        "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
      },
      redirect: "follow",
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchTidalMetadata(tidalId, timeoutMs) {
  const sourceUrls = [
    `https://tidal.com/browse/track/${encodeURIComponent(tidalId)}`,
    `https://tidal.com/track/${encodeURIComponent(tidalId)}`,
  ];

  const errors = [];
  for (const sourceUrl of sourceUrls) {
    try {
      const response = await fetchWithTimeout(sourceUrl, timeoutMs);
      if (!response.ok) {
        errors.push(`${sourceUrl} HTTP ${response.status}`);
        continue;
      }

      const html = await response.text();
      const metadata = extractMetadata(html);
      const hasMetadata = metadata.tidalTitle || metadata.tidalArtist || metadata.tidalAlbum || metadata.tidalIsrc;
      return {
        tidalId,
        ...metadata,
        metadataStatus: metadata.tidalIsrc ? "ok" : hasMetadata ? "no_isrc" : "failed",
        sourceUrl,
        error: "",
        fetchedAt: new Date().toISOString(),
      };
    } catch (error) {
      errors.push(`${sourceUrl} ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    tidalId,
    tidalTitle: "",
    tidalArtist: "",
    tidalAlbum: "",
    tidalIsrc: "",
    metadataStatus: "failed",
    sourceUrl: sourceUrls[0],
    error: errors.join(" | "),
    fetchedAt: new Date().toISOString(),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const metadataDir = findMetadataDir();
  const tidalIds = await listTidalIds(metadataDir);
  const selectedIds = tidalIds.slice(args.start, args.limit ? args.start + args.limit : undefined);
  const cache = await readCache();

  console.log(`Serato TIDAL metadata dir: ${metadataDir}`);
  console.log(`Total XML IDs: ${tidalIds.length}`);
  console.log(`Processing ${selectedIds.length} IDs from index ${args.start}`);
  console.log(`Cache: ${CACHE_PATH}`);

  for (let index = 0; index < selectedIds.length; index += 1) {
    const tidalId = selectedIds[index];
    const absoluteIndex = args.start + index;
    if (!args.force && cache[tidalId]) {
      console.log(`[${absoluteIndex}] ${tidalId} cache ${cache[tidalId].metadataStatus}`);
      continue;
    }

    console.log(`[${absoluteIndex}] ${tidalId} fetch`);
    cache[tidalId] = await fetchTidalMetadata(tidalId, args.timeout);
    await writeCache(cache);
    if (index < selectedIds.length - 1 && args.delay > 0) await sleep(args.delay);
  }

  await mkdir(OUTPUT_DIR, { recursive: true });
  const rows = Object.values(cache).sort((a, b) => Number(a.tidalId) - Number(b.tidalId));
  const catalogHeaders = ["tidalId", "tidalTitle", "tidalArtist", "tidalAlbum", "tidalIsrc", "metadataStatus", "sourceUrl", "fetchedAt"];
  const errorHeaders = ["tidalId", "metadataStatus", "sourceUrl", "error", "fetchedAt"];
  await writeCsv(CATALOG_CSV, catalogHeaders, rows);
  await writeCsv(ERRORS_CSV, errorHeaders, rows.filter((row) => row.metadataStatus === "failed"));

  console.log(`Wrote ${CATALOG_CSV}`);
  console.log(`Wrote ${ERRORS_CSV}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
