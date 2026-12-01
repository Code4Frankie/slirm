import { CleanTitle } from '../titleImport.service';

// Pure: decides what a sync would change, with no database access, so every rule here is unit-tested.
//
// POLICY (what "the GIS is the source of truth" means in practice)
//   GIS wins for:   file number, parcel id, LGA, land use, plot size, title status (revoked/expired), location.
//   GIS wins for the owner name and phone only when it actually has a value: an empty GIS field never erases
//   what we hold (phone numbers are usually collected by SLIRMS, not the GIS).
//   Rent: a rent a staff member typed in by hand (rentSource MANUAL) is never overwritten; otherwise it follows
//   the GIS file or the rate card.
//   Titles that vanish from the GIS are FLAGGED (NOT_IN_GIS), never deleted and never stopped from being billed.

export interface ExistingTitle {
  id: string; fileNo: string; fileNoKey: string; gisId?: string; source?: string;
  ownerName: string; phone?: string; lgaId: string; landUse: string; plotSizeSqm?: number;
  annualRentKobo: number; rentSource?: string; status: string; reviewFlags: string[]; location?: { lat: number; lng: number };
}
export interface NextTitle {
  fileNo: string; fileNoKey: string; gisId?: string; ownerName: string; phone?: string; lgaId: string; landUse: string; plotSizeSqm?: number;
  annualRentKobo: number; rentSource?: string; status: string; reviewFlags: string[]; location?: { lat: number; lng: number };
}
export interface PlanUpdate { id: string; existing: ExistingTitle; next: NextTitle; fields: string[] }
export interface Conflict { row: number; fileNo: string; message: string }

const SOFT_RENT_FLAGS = ['NO_RENT', 'NO_RATE', 'NO_AREA', 'BAD_RENT'];
const near = (a?: number, b?: number, tol = 1e-5) => (a === undefined || b === undefined ? a === b : Math.abs(a - b) <= tol);

export function mergeTitle(ex: ExistingTitle, inc: CleanTitle): NextTitle {
  const manualRent = ex.rentSource === 'MANUAL' && ex.annualRentKobo > 0;
  const rent = manualRent ? ex.annualRentKobo : inc.annualRentKobo;
  const ownerKept = !inc.ownerName && !!ex.ownerName;
  const phoneKept = !inc.phone && !!ex.phone;

  // the GIS's view of the title; "needs review" only means "no rent yet", which we recompute below
  const gisStatus = inc.status === 'NEEDS_REVIEW' ? 'ACTIVE' : inc.status;
  const status = gisStatus === 'ACTIVE' && !rent ? 'NEEDS_REVIEW' : gisStatus;

  let flags = inc.reviewFlags.filter((f) => f !== 'NOT_IN_GIS');
  if (manualRent) flags = flags.filter((f) => !SOFT_RENT_FLAGS.includes(f));
  if (ownerKept) flags = flags.filter((f) => f !== 'MISSING_OWNER');
  if (phoneKept) flags = flags.filter((f) => f !== 'BAD_PHONE');

  return {
    fileNo: inc.fileNo, fileNoKey: inc.fileNoKey, gisId: inc.gisId ?? ex.gisId,
    ownerName: inc.ownerName || ex.ownerName, phone: inc.phone ?? ex.phone,
    lgaId: inc.lgaId, landUse: inc.landUse, plotSizeSqm: inc.plotSizeSqm ?? ex.plotSizeSqm,
    annualRentKobo: rent, rentSource: manualRent ? 'MANUAL' : inc.rentSource ?? (rent ? ex.rentSource : undefined),
    status, reviewFlags: flags, location: inc.location ?? ex.location,
  };
}

/** Which tracked fields differ between what we hold and what the sync wants to store. */
export function diffTitle(ex: ExistingTitle, next: NextTitle): string[] {
  const f: string[] = [];
  if (ex.fileNo !== next.fileNo) f.push('fileNo');
  if ((ex.gisId ?? '') !== (next.gisId ?? '')) f.push('gisId');
  if (ex.ownerName !== next.ownerName) f.push('ownerName');
  if ((ex.phone ?? '') !== (next.phone ?? '')) f.push('phone');
  if (ex.lgaId !== next.lgaId) f.push('lgaId');
  if (ex.landUse !== next.landUse) f.push('landUse');
  if (!near(ex.plotSizeSqm, next.plotSizeSqm, 0.05)) f.push('plotSizeSqm');
  if (ex.annualRentKobo !== next.annualRentKobo) f.push('annualRentKobo');
  if (ex.status !== next.status) f.push('status');
  if (next.location && !(ex.location && near(ex.location.lat, next.location.lat) && near(ex.location.lng, next.location.lng))) f.push('location');
  if ([...ex.reviewFlags].sort().join() !== [...next.reviewFlags].sort().join()) f.push('reviewFlags');
  return f;
}

export function planSync(incoming: CleanTitle[], existing: ExistingTitle[]) {
  const byGis = new Map<string, ExistingTitle>();
  const byKey = new Map<string, ExistingTitle>();
  for (const e of existing) { if (e.gisId) byGis.set(e.gisId, e); byKey.set(e.fileNoKey, e); }

  const used = new Set<string>();
  const creates: CleanTitle[] = [];
  const updates: PlanUpdate[] = [];
  const unchanged: string[] = [];
  const conflicts: Conflict[] = [];

  for (const inc of incoming) {
    const viaGis = inc.gisId ? byGis.get(inc.gisId) : undefined;
    const ex = viaGis ?? byKey.get(inc.fileNoKey);
    if (!ex) { creates.push(inc); continue; }
    if (used.has(ex.id)) { conflicts.push({ row: inc.rowNumber, fileNo: inc.fileNo, message: 'two rows in the GIS point at the same title' }); continue; }
    // matched by parcel id but the file number was changed to one another title already has
    const clash = byKey.get(inc.fileNoKey);
    if (viaGis && clash && clash.id !== ex.id) { conflicts.push({ row: inc.rowNumber, fileNo: inc.fileNo, message: `file number is already used by another title (${clash.fileNo})` }); continue; }
    used.add(ex.id);
    const next = mergeTitle(ex, inc);
    const fields = diffTitle(ex, next);
    if (fields.length) updates.push({ id: ex.id, existing: ex, next, fields });
    else unchanged.push(ex.id);
  }

  // only titles that came from the GIS can "go missing"; ones typed in or uploaded by staff are never flagged
  const missing = existing.filter((e) => e.source === 'GIS' && !used.has(e.id));
  return { creates, updates, unchanged, missing, conflicts };
}

/** Refuse to act on a result that looks like a broken feed or a wrong mapping rather than real change. */
export function guardReason(a: { fetched: number; valid: number; rejected: number; gisTitles: number; missing: number; force: boolean }) {
  const abort =
    !a.force && (a.valid === 0 || (a.fetched > 0 && a.rejected / a.fetched > 0.3))
      ? `${a.rejected} of ${a.fetched} rows were rejected, which usually means a wrong column mapping. Nothing was changed.`
      : null;
  const skipMissing =
    !a.force && a.missing > Math.max(50, a.gisTitles * 0.2)
      ? `${a.missing} of ${a.gisTitles} known titles are missing from the feed, which looks like a partial or broken export. They were not flagged.`
      : null;
  return { abort, skipMissing };
}
