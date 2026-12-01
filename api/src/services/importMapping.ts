import { z } from 'zod';

export const CANONICAL_FIELDS = [
  'file_no', 'gis_id', 'owner_name', 'phone', 'lga', 'land_use', 'plot_size', 'annual_rent', 'title_status',
] as const;
export type CanonicalField = (typeof CANONICAL_FIELDS)[number];

const col = z.string().trim().min(1).optional();

/** How to read one state's export. `fields` maps our field -> their column name. */
export const mappingSchema = z.object({
  fields: z.object({
    file_no: col, gis_id: col, owner_name: col, phone: col, lga: col,
    land_use: col, plot_size: col, annual_rent: col, title_status: col,
  }).strict().default({}),
  lgaAliases: z.record(z.string(), z.string()).optional(), // their LGA text -> our LGA name
  landUseAliases: z.record(z.string(), z.string()).optional(), // their land-use text -> RESIDENTIAL etc.
  rentMode: z.enum(['FILE_ELSE_CALCULATED', 'FILE_ONLY', 'CALCULATED_ONLY']).default('FILE_ELSE_CALCULATED'),
  rentUnit: z.enum(['NAIRA', 'KOBO']).default('NAIRA'),
  plotSizeUnit: z.enum(['SQM', 'HECTARES', 'SQFT']).default('SQM'),
  defaultLga: z.string().trim().optional(), // whole file is one LGA and has no LGA column
  defaultLandUse: z.string().trim().optional(),
});
export type ImportMappingConfig = z.infer<typeof mappingSchema>;

const norm = (h: string) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

// Candidate column names, best first. Includes the 10-character truncations DBF/shapefiles produce.
const ALIASES: Record<CanonicalField, string[]> = {
  file_no: ['file_no', 'fileno', 'file_number', 'file_num', 'file', 'file_ref', 'title_no', 'certificate_no', 'cofo_no', 'plot_no', 'plotno', 'plot_number'],
  gis_id: ['gis_id', 'gisid', 'parcel_id', 'parcelid', 'objectid', 'object_id', 'fid', 'uid', 'id'],
  owner_name: ['owner_name', 'owner', 'ownername', 'owner_nam', 'title_holder', 'holder', 'allottee', 'grantee', 'name'],
  phone: ['phone', 'phone_number', 'phone_no', 'phone_num', 'telephone', 'tel', 'gsm', 'mobile', 'contact'],
  lga: ['lga', 'lga_name', 'lganame', 'lga_nam', 'local_government', 'local_govt', 'lg_area'],
  land_use: ['land_use', 'landuse', 'land_use_type', 'land_use_c', 'use_type', 'usage', 'use', 'purpose'],
  plot_size: ['plot_size', 'plotsize', 'plot_size_sqm', 'plot_area', 'area_sqm', 'area_m2', 'shape_area', 'shape_area_', 'area', 'size'],
  annual_rent: ['annual_rent', 'annualrent', 'ground_rent', 'groundrent', 'annual_ground_rent', 'rent_amount', 'rent_amt', 'rent'],
  title_status: ['title_status', 'tenure_status', 'status'],
};

/** Best-guess mapping from the file's headers. The user reviews and corrects it in the UI. */
export function suggestMapping(headers: string[]): Partial<Record<CanonicalField, string>> {
  const byNorm = new Map<string, string>();
  for (const h of headers) if (!byNorm.has(norm(h))) byNorm.set(norm(h), h);
  const used = new Set<string>();
  const out: Partial<Record<CanonicalField, string>> = {};
  for (const field of CANONICAL_FIELDS) {
    const hit = ALIASES[field].find((a) => byNorm.has(a) && !used.has(a));
    if (hit) { out[field] = byNorm.get(hit)!; used.add(hit); }
  }
  return out;
}

/** Why a mapping cannot be used with a file whose columns are `headers`, or null if it is fine. */
export function mappingProblem(mapping: ImportMappingConfig, headers: string[]): string | null {
  const missing = Object.entries(mapping.fields).filter(([, c]) => c && !headers.includes(c));
  if (missing.length) return `Column(s) not found in the file: ${missing.map(([f, c]) => `${f} -> "${c}"`).join(', ')}`;
  if (!mapping.fields.file_no) return 'Choose which column holds the file number (file_no).';
  if (!mapping.fields.lga && !mapping.defaultLga) return 'Choose the LGA column, or set defaultLga if the whole file is one LGA.';
  if (!mapping.fields.land_use && !mapping.defaultLandUse) return 'Choose the land-use column, or set defaultLandUse.';
  return null;
}
