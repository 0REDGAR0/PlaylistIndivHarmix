# Serato TIDAL Matching Strategy

Goal: apply local Serato TIDAL BPM/key analyses to Spotify tracks without guessing.

## Current State

- Spotify playlist tracks expose `external_ids.isrc`; the test playlist had 288/288 tracks with ISRC.
- Serato TIDAL XML files expose BPM/key/Camelot by TIDAL ID.
- Public TIDAL pages did not provide useful metadata on the first 100 tested IDs; they returned generic pages without usable ISRC.
- Serato keeps a local TIDAL metadata database at `C:\Users\edgar\AppData\Local\Serato\Library\tidal.sqlite`.
- `tidal.sqlite` contains at least TIDAL ID, title, artist, album, year, and key for some tracks, for example `100320317` -> `Asalto (Explicit)` / `JUL` / `La zone en personne`.
- A TIDAL ID existing in Serato only proves that Serato has an analysis for that ID. It does not prove that the ID belongs to the Spotify track being mapped.
- Serato `database V2` inspection found Serato record markers (`otrk`, `pfil`, `tsng`, `ktbpm`, `tkey`, etc.), but it has not yet revealed a reliable TIDAL table.
- Fuzzy title/artist matching must not be used as silent automatic matching.
- Manual "Lier Serato" remains only a debug/fallback tool.

## Recommended Workflow

1. Load the Spotify playlist in PlaylistIndivHarmix.
2. Click `Preparer les donnees Serato`.
3. Review the visible preparation state: Serato analyses loaded, Spotify ISRC coverage, suggestions loaded, suggestions to review, and accepted links.
4. Review strong suggestions manually.
5. Use `Accepter les suggestions fortes visibles` only when the visible results are coherent.
6. Correct accepted links in `Liens Serato acceptes` if needed.
7. Prepare the harmonic order.
8. Export the sorted playlist.

The simple UI path is designed for DJ preparation speed. It loads Serato analysis state and shows what remains to review, but it never accepts suggestions automatically.

## Advanced CSV Workflow

The CSV buttons are available under `Options avancees / Debug`. They are kept for inspection, migration, and manual repair workflows, not as the primary path.

1. Click `Exporter CSV ISRC Spotify` when a technical export of Spotify track IDs and ISRC values is needed.
2. Inspect Serato's local TIDAL database:
   `node scripts/inspect-serato-tidal-sqlite.js`
3. Build a local TIDAL catalog from `tidal.sqlite`:
   `node scripts/build-serato-tidal-sqlite-catalog.js`
4. Generate a mapping from the Spotify ISRC export and the SQLite catalog:
   `node scripts/build-spotify-tidal-mapping.js --spotify-csv "C:\Users\edgar\Downloads\playlistindivharmix_spotify_isrc_export.csv" --tidal-catalog output/serato_tidal_sqlite_catalog.csv`
5. Import `output/spotify_tidal_mapping_verified.csv` with `Importer mapping CSV` when a direct mapping has already been prepared.
6. Import `output/spotify_tidal_mapping_suggestions.csv` with `Importer suggestions CSV` when suggestions should be reviewed in the UI.
7. The app validates each TIDAL ID against local Serato TIDAL XML analyses.
8. If `tidalIsrc` equals the Spotify ISRC, the mapping is marked `Serato verifie ISRC`.
9. If no `tidalIsrc` is present in `tidal.sqlite`, the row must not be auto-validated. Use suggestions only for human review.
10. If `tidalIsrc` differs from the Spotify ISRC, the row is rejected as a mismatch by the app import.
11. When accepted manually, the app applies BPM/Key/Camelot from Serato.

ISRC is the official identifier for a specific music recording. In this app, matching Spotify ISRC and TIDAL ISRC is the only strong proof that both services refer to the same recording.

## Reviewing Suggestions In The UI

`output/spotify_tidal_mapping_suggestions.csv` is a review aid generated from `tidal.sqlite` metadata. It can contain close title/artist/album matches, but these rows are not validated by ISRC.

In PlaylistIndivHarmix:

1. Click `Importer suggestions CSV`.
2. Select `output/spotify_tidal_mapping_suggestions.csv`.
3. Review each suggestion side by side:
   Spotify title, artist, album, ISRC, duration.
   Serato/TIDAL ID, title, artist, album, year, key, optional TIDAL ISRC.
4. Use `Accepter comme lien manuel` only after human control.
5. Use `Ignorer` when the suggestion is not the same recording.

Accepting a suggestion applies Serato BPM/Key/Camelot if the TIDAL ID exists in the Serato XML analyses. This creates a manual or unverified link, not a strong verification.

The app must never mark a suggestion as `linked_verified` unless `tidalIsrc` exists and exactly equals the Spotify ISRC. Title, artist, album, year, key, and duration can help human review, but they do not prove the mapping.

The review panel provides filters for larger suggestion sets:

- Status: all suggestions, unprocessed suggestions, or ignored suggestions.
- Folder: all tracks, unclassified tracks, or one specific folder.
- Same artist.
- Same album.
- Exact or very close title.
- Serato BPM/Key available in local XML metadata.
- Hide tracks already linked to a TIDAL ID.

The review panel also provides a text search. It searches across Spotify title, artist, album, ISRC, TIDAL ID, TIDAL title, artist, album, year, key, and TIDAL ISRC when present. Search is case-insensitive and accent-insensitive, so queries such as `jul`, `asalto`, `100320317`, or `la zone` can quickly narrow the suggestion list.

Search combines with the active filters and sort. It is only a navigation aid and must not validate a mapping automatically.

The review list is paginated locally after filters, search, and sort are applied. Page sizes are 25, 50, 100, or all filtered suggestions, with 50 as the default. Pagination changes only what is visible on screen; it does not change validation or application rules.

Imported suggestions and the review state are persisted in `sessionStorage` under explicit PlaylistIndivHarmix keys. Refreshing the page can restore the suggestion list, ignored statuses, import summary, search, filters, sort, page size, current page, and the manual-accept counter. Restoring the session never applies BPM/Key/Camelot or creates links automatically; it only restores the review UI. The review can be cleared with `Reinitialiser revue suggestions`.

Suggestions are sorted by confidence by default, with optional sorts by Spotify artist/title/album or TIDAL artist/album.

Confidence levels are visual aids only:

- `Fort`: same or very close title plus same or close artist.
- `Moyen`: same or close artist plus same or close album.
- `Faible`: partial match only.

These levels must never promote a suggestion to `linked_verified`. They only help decide which suggestions to inspect first.

Accepting a suggestion from any page remains manual unless a TIDAL ISRC exists and exactly equals the Spotify ISRC.

The bulk action `Accepter les suggestions fortes visibles` is a manual review shortcut. It only considers currently visible strong suggestions after filters/search, skips ignored and already linked tracks, requires local Serato harmonic data, and opens a preview before applying anything. Confirming the preview applies each eligible row as `linked_manual`, except the rare case where TIDAL ISRC exactly equals Spotify ISRC, which may become `linked_verified`. Medium and weak suggestions are never included in this bulk action.

## Auditing Accepted Serato Links

The `Liens Serato acceptes` panel lists tracks that already have a local Spotify -> Serato/TIDAL link. It is an audit and correction view only. It does not write to Serato files and it does not modify the original Spotify playlist.

Each row shows:

- Spotify title, artist, album, and ISRC.
- Linked `tidalId`.
- TIDAL title, artist, and album when those values were known from the imported CSV or suggestion.
- Applied BPM, key, and Camelot from Serato.
- Link status: `Serato manuel`, `Serato non verifie`, or `Serato verifie ISRC`.

The panel provides counters for total links, manual links, unverified links, ISRC-verified links, links with BPM/Camelot, and links without BPM/Camelot.

Filters are local UI filters:

- `Tous`.
- `Manuels`.
- `Non verifies`.
- `Verifies ISRC`.
- `Avec BPM/Camelot`.
- `Sans BPM/Camelot`.

The text search covers Spotify title, artist, album, ISRC, linked `tidalId`, and known TIDAL title, artist, album, or ISRC.

Available actions:

- `Ouvrir TIDAL`: opens the linked TIDAL track page in the browser.
- `Copier tidalId`: copies the linked ID to the clipboard when available.
- `Delier`: asks for confirmation, removes only the local link, clears the Serato BPM/Key/Camelot applied from that link, and puts the track back in the state to map. If the link came from a suggestion and enough metadata is still available, the suggestion can be restored into the review list.
- `Modifier / remplacer le tidalId`: asks for a replacement ID, verifies that it exists in the local Serato analyses, then applies the replacement BPM/Key/Camelot.

Replacing a link is a manual correction. The replacement status is `linked_manual` unless a known TIDAL ISRC exactly equals the Spotify ISRC. The app must never set `linked_verified` from title, artist, album, BPM, key, duration, or user confidence.

## Local Catalog Scripts

`scripts/inspect-serato-tidal-sqlite.js` opens `tidal.sqlite` in read-only mode, lists tables/columns, samples rows, and searches for known TIDAL values such as `streaming://tidal/100320317`, `Asalto`, `JUL`, and `La zone en personne`.

Output:
- `output/serato_tidal_sqlite_inspection.txt`

`scripts/build-serato-tidal-sqlite-catalog.js` opens `tidal.sqlite` in read-only mode and extracts rows containing `streaming://tidal/ID`.

Output:
- `output/serato_tidal_sqlite_catalog.csv`

Columns:
- `tidalId,tidalTitle,tidalArtist,tidalAlbum,tidalYear,tidalKey,tidalIsrc,metadataStatus,source`

Until an ISRC is found in this local database, title/artist/album matches are only suggestions. The strong validation rule remains Spotify ISRC equals TIDAL ISRC.

`scripts/build-serato-tidal-catalog.js` reads the Serato TIDAL XML directory in read-only mode, extracts TIDAL IDs from XML filenames, and tries to fetch public TIDAL metadata for each ID. This is now secondary because the first public-page tests did not expose useful metadata.

Inputs:
- `SERATO_TIDAL_METADATA_DIR`, or fallback to the local Serato TIDAL metadata directory.
- CLI options: `--limit`, `--start`, `--force`, `--delay`, `--timeout`.

Outputs:
- `.cache/serato-tidal-catalog-cache.json`
- `output/serato_tidal_catalog.csv`
- `output/serato_tidal_catalog_errors.csv`

`scripts/build-spotify-tidal-mapping.js` crosses the Spotify ISRC export with the local TIDAL catalog.

Inputs:
- `--spotify-csv "C:\Users\edgar\Downloads\playlistindivharmix_spotify_isrc_export.csv"`
- `--tidal-catalog output/serato_tidal_sqlite_catalog.csv`

Outputs:
- `output/spotify_tidal_mapping_verified.csv`: importable in the app, ISRC-exact only.
- `output/spotify_tidal_mapping_suggestions.csv`: human review only, never auto-validated.
- `output/spotify_tidal_mapping_unmatched.csv`: no usable match.

If neither `tidal.sqlite` nor public TIDAL metadata exposes ISRC values, the verified file should stay empty or partial. In that case, do not auto-apply suggestions.

## Matching Priority

1. Direct TIDAL ID matching from Serato `database V2`, if a reliable table is decoded later.
2. ISRC-based mapping: Spotify track -> ISRC -> trusted TIDAL ID -> Serato XML.
3. Imported CSV mapping with columns:
   `spotifyTrackId,isrc,title,artist,album,tidalId,tidalTitle,tidalArtist,tidalAlbum,tidalIsrc,validationSource`.
4. Title/artist matching only as an assisted workflow with explicit user validation.

## Validation Status

- `linked_verified`: TIDAL ISRC equals Spotify ISRC. This is the strong validation path.
- `linked_unverified`: TIDAL ID exists in Serato, but no strong proof was provided.
- `linked_manual`: link entered manually, or accepted manually from a Serato SQLite suggestion.

Title and artist can help visual review, but they must not silently validate a mapping automatically.

## Constraints

- Do not modify Serato files.
- Do not modify the original Spotify playlist.
- Do not enable GetSongBPM by default.
- Do not rely on fuzzy title/artist matching for automatic application.
