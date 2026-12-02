import { Types } from 'mongoose';
import { Title } from '../models/Title';
import { cleanFileNo, fileNoKey } from '../utils/fileNo';
import { calculateRentKobo, RentRate } from '../utils/rent';
import { SourceRow } from './importReader';
import { CanonicalField, ImportMappingConfig } from './importMapping';

export interface RowError { row: number; fileNo?: string; message: string }
export interface CleanTitle {
  rowNumber: number;
  fileNo: string;
  fileNoKey: string;
  gisId?: string;
  ownerName: string;
  phone?: string;
  lgaId: string;
  landUse: string;
  plotSizeSqm?: number;
  annualRentKobo: number;
  rentSource?: 'FILE' | 'CALCULATED' | 'MANUAL';
  status: 'ACTIVE' | 'INACTIVE' | 'REVOKED' | 'NEEDS_REVIEW';
  reviewFlags: string[];
  location?: { lat: number; lng: number };
}

// ---------- value parsing ----------
export function parseNairaToKobo(input: string): number | null {
  const cleaned = input.replace(/[₦,\s]/g, '').replace(/^NGN/i, '').replace(/^N(?=\d)/i, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const kobo = Math.round(Number(cleaned) * 100);
  return kobo > 0 ? kobo : null;
}

/** Normalises to 0XXXXXXXXXX. Excel often drops the leading zero, so 10 digits is accepted. */
export function normalizePhone(input: string): string | null {
  let d = input.replace(/\D/g, '');
  if (d.startsWith('234') && d.length === 13) d = '0' + d.slice(3);
  else if (d.length === 10) d = '0' + d;
  return /^0\d{10}$/.test(d) ? d : null;
}

export function parseArea(input: string, unit: ImportMappingConfig['plotSizeUnit']): number | null {
  const m = input.replace(/,/g, '').match(/\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  const sqm = unit === 'HECTARES' ? n * 10_000 : unit === 'SQFT' ? n * 0.092903 : n;
  return sqm > 0 ? Math.round(sqm * 10) / 10 : null;
}

/** "Makurdi LGA", "MAKURDI", "Makurdi Local Government" and "makurdi" all compare equal. */
export const lgaKey = (s: string) =>
  s.toLowerCase().replace(/\b(local government( area)?|l\.?g\.?a\.?)\b/g, '').replace(/[^a-z]/g, '');

const USE_HINTS: [RegExp, string][] = [
  [/RESID|HOUSING|DWELL/, 'RESIDENTIAL'],
  [/COMMERC|BUSINESS|SHOP|OFFICE|MARKET/, 'COMMERCIAL'],
  [/INDUS|FACTORY|WAREHOUSE/, 'INDUSTRIAL'],
  [/AGRIC|FARM/, 'AGRICULTURAL'],
  [/INSTIT|SCHOOL|CHURCH|MOSQUE|HOSPITAL|GOVERN|PUBLIC/, 'INSTITUTIONAL'],
];

export function resolveLandUse(value: string, aliases: Record<string, string> | undefined, allowed: string[]): string | null {
  const ok = new Set(allowed.map((u) => u.toUpperCase()));
  const v = value.trim();
  if (!v) return null;
  const aliasHit = Object.entries(aliases ?? {}).find(([k]) => k.trim().toLowerCase() === v.toLowerCase());
  if (aliasHit && ok.has(aliasHit[1].toUpperCase())) return aliasHit[1].toUpperCase();
  const up = v.toUpperCase();
  if (ok.has(up)) return up;
  for (const [re, use] of USE_HINTS) if (re.test(up) && ok.has(use)) return use;
  return null;
}

function statusFrom(value: string): 'ACTIVE' | 'INACTIVE' | 'REVOKED' {
  if (/revok|expire|cancel|forfeit|lapse/i.test(value)) return 'REVOKED';
  if (/inactive|dormant|suspend/i.test(value)) return 'INACTIVE';
  return 'ACTIVE';
}

// ---------- preparing rows (pure: no DB) ----------
export interface PrepareContext {
  lgaByKey: Map<string, string>; // lgaKey(name) -> lgaId
  allowedLandUses: string[];
  restrictLgaId?: string; // OFFICERs may only upload for their own LGA
  rentRates: RentRate[];
  source: 'UPLOAD' | 'GIS' | 'MANUAL';
}
export interface UnmappedValue { value: string; rows: number }

export function prepareTitles(rows: SourceRow[], mapping: ImportMappingConfig, ctx: PrepareContext) {
  const valid: CleanTitle[] = [];
  const errors: RowError[] = [];
  const seenKey = new Map<string, number>();
  const seenGis = new Map<string, number>();
  const unmapped = { lga: new Map<string, number>(), landUse: new Map<string, number>() };
  const bump = (m: Map<string, number>, v: string) => m.set(v || '(blank)', (m.get(v || '(blank)') ?? 0) + 1);
  const lgaAlias = new Map(Object.entries(mapping.lgaAliases ?? {}).map(([k, v]) => [k.trim().toLowerCase(), v]));

  for (const row of rows) {
    const get = (f: CanonicalField) => {
      const c = mapping.fields[f];
      return c ? (row.data[c] ?? '').trim() : '';
    };
    const problems: string[] = [];
    const flags: string[] = [];

    // identity
    const fileNo = cleanFileNo(get('file_no'));
    const key = fileNoKey(fileNo);
    if (key.length < 3 || fileNo.length > 60) problems.push('file number must be 3-60 characters');
    else if (seenKey.has(key)) problems.push(`duplicate file number in this file (first seen on row ${seenKey.get(key)})`);
    const gisId = get('gis_id') || undefined;
    if (gisId) {
      if (seenGis.has(gisId)) problems.push(`duplicate GIS id (first seen on row ${seenGis.get(gisId)})`);
    }

    // LGA
    const lgaRaw = get('lga') || mapping.defaultLga || '';
    const aliased = lgaAlias.get(lgaRaw.toLowerCase()) ?? lgaRaw;
    const lgaId = ctx.lgaByKey.get(lgaKey(aliased));
    if (!lgaId) { problems.push(`unknown LGA "${lgaRaw}"`); bump(unmapped.lga, lgaRaw); }
    else if (ctx.restrictLgaId && lgaId !== ctx.restrictLgaId) problems.push('you can only upload titles for your own LGA');

    // land use
    const useRaw = get('land_use') || mapping.defaultLandUse || '';
    const landUse = resolveLandUse(useRaw, mapping.landUseAliases, ctx.allowedLandUses);
    if (!landUse) { problems.push(`unrecognised land use "${useRaw}"`); bump(unmapped.landUse, useRaw); }

    if (key.length >= 3 && !seenKey.has(key)) seenKey.set(key, row.rowNumber);
    if (gisId && !seenGis.has(gisId)) seenGis.set(gisId, row.rowNumber);

    if (problems.length) {
      errors.push({ row: row.rowNumber, fileNo: fileNo || undefined, message: problems.join('; ') });
      continue;
    }

    // soft fields: problems here flag the title for review but never reject it
    const ownerName = get('owner_name').replace(/\s+/g, ' ');
    if (!ownerName) flags.push('MISSING_OWNER');

    let phone: string | undefined;
    if (get('phone')) {
      phone = normalizePhone(get('phone')) ?? undefined;
      if (!phone) flags.push('BAD_PHONE');
    }

    let plotSizeSqm: number | undefined;
    if (get('plot_size')) {
      plotSizeSqm = parseArea(get('plot_size'), mapping.plotSizeUnit) ?? undefined;
      if (plotSizeSqm === undefined) flags.push('BAD_AREA');
    }
    if (plotSizeSqm === undefined && row.geo && row.geo.areaSqm > 0) plotSizeSqm = row.geo.areaSqm; // measured from the parcel shape

    let annualRentKobo = 0;
    let rentSource: 'FILE' | 'CALCULATED' | undefined;
    if (mapping.rentMode !== 'CALCULATED_ONLY' && get('annual_rent')) {
      const raw = get('annual_rent');
      const kobo = mapping.rentUnit === 'KOBO' ? (/^\d+$/.test(raw.replace(/[,\s]/g, '')) ? Number(raw.replace(/[,\s]/g, '')) : null) : parseNairaToKobo(raw);
      if (kobo && kobo > 0) { annualRentKobo = kobo; rentSource = 'FILE'; } else flags.push('BAD_RENT');
    }
    if (!annualRentKobo && mapping.rentMode !== 'FILE_ONLY') {
      const r = calculateRentKobo({ plotSizeSqm, landUse: landUse!, lgaId, rates: ctx.rentRates });
      if ('kobo' in r) { annualRentKobo = r.kobo; rentSource = 'CALCULATED'; } else flags.push(r.reason);
    }
    if (!annualRentKobo) flags.push('NO_RENT');

    let status: CleanTitle['status'] = get('title_status') ? statusFrom(get('title_status')) : 'ACTIVE';
    if (status === 'ACTIVE' && !annualRentKobo) status = 'NEEDS_REVIEW'; // cannot be billed until rent is set
    if (status === 'REVOKED') flags.push('REVOKED');

    valid.push({
      rowNumber: row.rowNumber, fileNo, fileNoKey: key, gisId, ownerName, phone, lgaId: lgaId!, landUse: landUse!,
      plotSizeSqm, annualRentKobo, rentSource, status, reviewFlags: flags,
      location: row.geo ? { lat: row.geo.lat, lng: row.geo.lng } : undefined,
    });
  }

  const top = (m: Map<string, number>): UnmappedValue[] =>
    [...m].map(([value, rows]) => ({ value, rows })).sort((a, b) => b.rows - a.rows).slice(0, 50);
  const flagCounts: Record<string, number> = {};
  for (const v of valid) for (const f of v.reviewFlags) flagCounts[f] = (flagCounts[f] ?? 0) + 1;

  return {
    valid,
    errors,
    flagCounts,
    unmapped: { lga: top(unmapped.lga), landUse: top(unmapped.landUse) },
    rentSources: {
      FILE: valid.filter((v) => v.rentSource === 'FILE').length,
      CALCULATED: valid.filter((v) => v.rentSource === 'CALCULATED').length,
      NONE: valid.filter((v) => !v.rentSource).length,
    },
    needsReview: valid.filter((v) => v.status === 'NEEDS_REVIEW').length,
    expectedAnnualRevenueKobo: valid.filter((v) => v.status === 'ACTIVE').reduce((n, v) => n + v.annualRentKobo, 0),
  };
}

// ---------- one title typed in by hand (pure: no DB) ----------
export interface ManualTitleInput {
  fileNo: string;
  ownerName?: string;
  phone?: string;
  lgaId: string;
  landUse: string;
  plotSizeSqm?: number;
  annualRentNaira?: number;
}

/**
 * Checks and completes one title from the add-a-title form. It runs the same rules as an uploaded file
 * (file number, LGA, land use, phone, rent from the rate card, review flags), so the two can never disagree.
 */
export function prepareSingleTitle(input: ManualTitleInput, ctx: PrepareContext): { title: CleanTitle } | { error: string } {
  const lgaText = [...ctx.lgaByKey].find(([, id]) => id === input.lgaId)?.[0];
  if (!lgaText) return { error: 'Choose an LGA of this state.' };
  if (ctx.restrictLgaId && input.lgaId !== ctx.restrictLgaId) return { error: 'You can only add titles in your own LGA.' };
  if (input.phone && !normalizePhone(input.phone)) return { error: 'Phone must be a valid Nigerian number.' };

  const mapping: ImportMappingConfig = {
    fields: { file_no: 'FILE_NO', owner_name: 'OWNER', phone: 'PHONE', lga: 'LGA', land_use: 'LAND_USE', plot_size: 'PLOT', annual_rent: 'RENT' },
    rentMode: 'FILE_ELSE_CALCULATED', rentUnit: 'NAIRA', plotSizeUnit: 'SQM',
  };
  const data: Record<string, string> = {
    FILE_NO: input.fileNo, OWNER: input.ownerName ?? '', PHONE: input.phone ?? '', LGA: lgaText, LAND_USE: input.landUse,
    PLOT: input.plotSizeSqm !== undefined ? String(input.plotSizeSqm) : '',
    RENT: input.annualRentNaira !== undefined ? input.annualRentNaira.toFixed(2) : '',
  };
  const prepared = prepareTitles([{ rowNumber: 1, data }], mapping, ctx);
  if (prepared.errors.length) return { error: prepared.errors[0].message.replace(/^./, (c) => c.toUpperCase()) + '.' };
  const title = prepared.valid[0];
  if (title.rentSource === 'FILE') title.rentSource = 'MANUAL'; // the person typed it in, it did not come from a file
  return { title };
}

// ---------- persistence ----------
const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

export async function persistTitles(args: {
  stateId: string;
  valid: CleanTitle[];
  onDuplicate: 'skip' | 'update';
  dryRun: boolean;
  source: 'UPLOAD' | 'GIS' | 'MANUAL';
}) {
  const stateId = new Types.ObjectId(args.stateId);
  const existing = new Set<string>();
  for (const part of chunk(args.valid.map((v) => v.fileNoKey), 1000)) {
    const found = await Title.find({ stateId, fileNoKey: { $in: part } }).select('fileNoKey').lean();
    found.forEach((f) => existing.add(f.fileNoKey));
  }
  const toInsert = args.valid.filter((v) => !existing.has(v.fileNoKey));
  const toUpdate = args.valid.filter((v) => existing.has(v.fileNoKey));
  const result = {
    inserted: toInsert.length,
    updated: args.onDuplicate === 'update' ? toUpdate.length : 0,
    skippedExisting: args.onDuplicate === 'skip' ? toUpdate.length : 0,
  };
  if (args.dryRun) return result;

  const now = new Date();
  const doc = (v: CleanTitle) => ({
    stateId,
    fileNo: v.fileNo,
    fileNoKey: v.fileNoKey,
    gisId: v.gisId,
    source: args.source,
    lastSyncedAt: now,
    ownerName: v.ownerName,
    phone: v.phone,
    lgaId: new Types.ObjectId(v.lgaId),
    landUse: v.landUse,
    plotSizeSqm: v.plotSizeSqm,
    annualRentKobo: v.annualRentKobo,
    rentSource: v.rentSource,
    status: v.status,
    reviewFlags: v.reviewFlags,
    ...(v.location ? { location: { type: 'Point' as const, coordinates: [v.location.lng, v.location.lat] } } : {}),
  });

  let inserted = 0;
  for (const part of chunk(toInsert, 500)) {
    try {
      inserted += (await Title.insertMany(part.map(doc), { ordered: false })).length;
    } catch (e: any) {
      if (e?.code !== 11000 && !e?.writeErrors) throw e; // a concurrent upload created some of these
      inserted += e.insertedDocs?.length ?? 0;
    }
  }
  result.inserted = inserted;

  if (args.onDuplicate === 'update' && toUpdate.length) {
    for (const part of chunk(toUpdate, 500)) {
      await Title.bulkWrite(
        part.map((v) => {
          const { stateId: _s, fileNoKey: key, ...fields } = doc(v);
          return { updateOne: { filter: { stateId, fileNoKey: key }, update: { $set: fields } } };
        }),
        { ordered: false },
      );
    }
  }
  return result;
}
