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
2. Click `Exporter CSV ISRC Spotify`.
3. Inspect Serato's local TIDAL database:
   `node scripts/inspect-serato-tidal-sqlite.js`
4. Build a local TIDAL catalog from `tidal.sqlite`:
   `node scripts/build-serato-tidal-sqlite-catalog.js`
5. Generate a mapping from the Spotify ISRC export and the SQLite catalog:
   `node scripts/build-spotify-tidal-mapping.js --spotify-csv "C:\Users\edgar\Downloads\playlistindivharmix_spotify_isrc_export.csv" --tidal-catalog output/serato_tidal_sqlite_catalog.csv`
6. Import `output/spotify_tidal_mapping_verified.csv` in PlaylistIndivHarmix.
7. The app validates each TIDAL ID against local Serato TIDAL XML analyses.
8. If `tidalIsrc` equals the Spotify ISRC, the mapping is marked `Serato verifie ISRC`.
9. If no `tidalIsrc` is present in `tidal.sqlite`, the row must not be auto-validated. Use `output/spotify_tidal_mapping_suggestions.csv` only for human review.
10. If `tidalIsrc` differs from the Spotify ISRC, the row is rejected as a mismatch by the app import.
11. When accepted, the app applies BPM/Key/Camelot from Serato.
12. Prepare the harmonic order.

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

Suggestions are sorted by confidence by default, with optional sorts by Spotify artist/title/album or TIDAL artist/album.

Confidence levels are visual aids only:

- `Fort`: same or very close title plus same or close artist.
- `Moyen`: same or close artist plus same or close album.
- `Faible`: partial match only.

These levels must never promote a suggestion to `linked_verified`. They only help decide which suggestions to inspect first.

Accepting a suggestion from any page remains manual unless a TIDAL ISRC exists and exactly equals the Spotify ISRC.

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
