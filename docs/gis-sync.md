# GIS sync

Keeping titles in step with a state's GIS automatically (Phase 2). It reuses the mapping, rent and flagging rules from [importing-titles.md](importing-titles.md).

Keeps titles in step with a state's GIS automatically, reusing the same mapping, rent and flagging rules as the file import. Connections (super admin:
**GIS sync > Connect a GIS**, `/api/v1/gis`) can be an **ArcGIS REST layer** (`.../FeatureServer/0`), an **OGC WFS** (GeoServer etc.), or a **GeoJSON/CSV file at a URL**,
with optional credentials (bearer token, basic auth, custom header, ArcGIS token). We do not know in advance what BENGIS/NAGIS or any state's system exposes, so
the setup is: test the connection (reads one small page), see the columns and a suggested mapping, adjust it, save. State admins can then **Preview** (dry run) and **Sync**;
a source can also run **nightly** (`npm run job:gis`, Render cron in `render.yaml`).

**What a sync does.** It reads every feature (paged, up to 100,000), maps and validates them exactly like an upload, then plans the change against the titles we hold, matching
by **GIS parcel id first, then file number**, so a renumbered file is followed rather than duplicated. Policy (`services/gis/plan.ts`):
- The GIS decides file number, LGA, land use, plot size, location and title status (a revoked title stops being billed).
- An empty GIS owner or phone **never erases** what we hold (phone numbers are usually collected by SLIRMS).
- A rent a staff member typed in is **never overwritten**; otherwise rent follows the GIS value or the rate card.
- Titles that disappear are **flagged** `NOT_IN_GIS` for a person to review. They are never deleted and keep being billed. Typed-in titles are never flagged.
- Titles that become billable get this year's bill straight away, once the year's billing run has happened.
- Every run records counts, the first 100 field-by-field changes (before and after), and the rejected rows; the Titles page shows the flag.

**Safety.** A run is refused (nothing written) when most rows are rejected, which usually means a wrong mapping; missing titles are not flagged when a feed has suddenly lost
more than 20% of them (and at least 50), which looks like a partial export. Only the platform administrator can override (`force`). Only one sync runs per source at a time; a crashed
run's lock expires after 30 minutes. Credentials are encrypted at rest with `SECRETS_KEY` (AES-256-GCM), never returned by the API, and scrubbed from error messages. Because the server
fetches addresses that administrators type in, fetches are limited to **https**, refuse internal and private addresses (checked at connection time, including every redirect, so DNS tricks
and cloud-metadata addresses are blocked), and cap size and time. **Never set `GIS_ALLOW_PRIVATE` in production**; it exists only for local testing.
Changes to a title's rent apply to the *next* billing run; bills already issued keep their amount.
