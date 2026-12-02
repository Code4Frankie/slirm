# Importing titles

How titles get into SLIRMS from a file (CSV, Excel, GeoJSON, shapefile). For automatic, scheduled imports from a live GIS see [gis-sync.md](gis-sync.md).

## Adding one title by hand

For a title that is in neither a file nor the GIS: **Titles → Add title** (API: `POST /api/v1/titles`). It runs the same checks as an import (file number, LGA, land use, phone), calculates the rent from the rate card when you leave it blank, and refuses a file number that already exists. A title with a rent is created Active and gets this year's bill at once, so the owner can find it and pay online. With no rent and nothing to calculate it from it is saved as "Needs review" and not billed until someone sets a rent. Officers can only add titles in their own LGA. Titles added this way are marked as manually captured. A GIS sync never flags them as missing; if the GIS later contains the same file number, the sync updates the title like any other.

## Importing a file

Built for unknowns: we do not know in advance what format a state's GIS exports, what its columns are called,
or whether it holds rent amounts. Import is a 3-step flow (all staff endpoints, multipart field `file`, max 30 MB / 50,000 rows):

1. `POST /api/v1/titles/import/inspect`: reads the file and returns its columns, a suggested mapping, 5 sample rows,
   the distinct LGA and land-use values (with counts), the state's LGAs/land uses, and any saved mappings.
2. `POST /api/v1/titles/bulk-upload?dry_run=true`: validates with the chosen mapping and writes nothing.
3. Same call without `dry_run`: commits. Add form field `save_mapping_as=<name>` to reuse the mapping next time
   (`?mapping_name=<name>`). `?on_duplicate=skip|update` controls existing file numbers.

**Formats:** `.csv`, `.xlsx`, `.geojson` / `.json`, and zipped shapefiles (`.zip` with `.shp`+`.dbf`, plus `.prj` if projected;
UTM and other projected systems are reprojected to lat/lng). Samples are in `api/samples/`.

**Mapping** (form field `mapping`, JSON; `fields` maps our field to their column):
```json
{ "fields": {"file_no":"PLOT_NO","gis_id":"OBJECTID","owner_name":"OWNER","lga":"LGA_NAME","land_use":"LANDUSE",
             "plot_size":"AREA_SQM","annual_rent":"GROUND_RENT","title_status":"STATUS"},
  "lgaAliases": {"north bank":"Makurdi"}, "landUseAliases": {"mixed use":"COMMERCIAL"},
  "rentMode": "FILE_ELSE_CALCULATED", "rentUnit": "NAIRA", "plotSizeUnit": "SQM",
  "defaultLga": "Makurdi", "defaultLandUse": "RESIDENTIAL" }
```
Required: `file_no`, an LGA (column or `defaultLga`), a land use (column or `defaultLandUse`). Everything else is optional.

**How uncertainty is handled**
- **No rent field:** rent is calculated from the state's rate card (`GET/PUT /api/v1/settings/rent-rates`):
  `max(minimum, area x rate per sqm)`, with LGA-specific rates overriding the state-wide rate. If the file *does* have rent it is used
  (`rentMode`: `FILE_ELSE_CALCULATED` default, `FILE_ONLY`, `CALCULATED_ONLY`). Each title records `rentSource`.
- **No plot area:** measured from the parcel geometry when the file has shapes.
- **Never guesses:** if rent cannot be worked out (no rate, no area), the title is imported as `NEEDS_REVIEW` and is **not billed**.
- **Messy values:** "Makurdi LGA" / "MAKURDI", "Indust." / "Farm land", `N60,000`, hectares or sq ft, kobo, missing leading phone zero are all
  understood. Bad phone, bad rent and missing owner are *flagged* on the title (`reviewFlags`), not rejected.
  Revoked/expired/cancelled statuses import as `REVOKED` (not billed).
- **Values we cannot place** (an unknown LGA or land-use wording) reject only that row, and the response lists each distinct value
  with its row count under `unmapped`, so you add an alias and re-run.
- **File numbers** are matched by a letters-and-digits key, so `BN/MK/0012/2004`, `bn mk 0012 2004` and `BNMK00122004` are one title
  (uniqueness, citizen search, bill lookup).
- **GIS link:** titles keep `gisId`, `source`, `lastSyncedAt` and a map pin (`location`). Polygons stay in the GIS. This is what Phase 2 sync will
  match on. Re-importing with `on_duplicate=update` refreshes existing titles.
- Officers can only import for their own LGA. Real imports are written to the audit log.
