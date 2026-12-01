import { parse } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import path from 'path';
import { GeometryError, GeoStats, geometryStats } from '../utils/geo';
import { AppError } from '../utils/http';

export const MAX_ROWS = 50_000;
export type SourceFormat = 'csv' | 'xlsx' | 'geojson' | 'shapefile';

export interface SourceRow {
  rowNumber: number; // spreadsheet row, or feature number for GIS layers
  data: Record<string, string>; // keyed by the file's own column names
  geo?: GeoStats;
}
export interface SourceTable {
  format: SourceFormat;
  headers: string[];
  rows: SourceRow[];
  hasGeometry: boolean;
  geometryProblems: number; // features with missing or unusable geometry
}

const str = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v).trim();
};

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v) return String((v as { text: unknown }).text);
    return '';
  }
  return String(v);
}

async function readSheet(buffer: Buffer, ext: string): Promise<string[][]> {
  if (ext === '.csv') {
    return (parse(buffer, { bom: true, skip_empty_lines: true, relax_column_count: true }) as string[][]).map((r) =>
      r.map((c) => String(c ?? '').trim()),
    );
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new AppError(400, 'Could not read the Excel file. Re-save it as .xlsx or upload a CSV.');
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new AppError(400, 'The workbook has no sheets');
  const table: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    table.push(Array.from({ length: ws.columnCount }, (_, i) => cellText(row.getCell(i + 1).value).trim()));
  });
  return table;
}

function fromSheet(table: string[][], format: 'csv' | 'xlsx'): SourceTable {
  if (table.length < 2) throw new AppError(400, 'The file has no data rows');
  const headers = table[0].map((h) => h.trim());
  const rows: SourceRow[] = [];
  table.slice(1).forEach((cells, i) => {
    if (cells.every((c) => c === '')) return;
    const data: Record<string, string> = {};
    headers.forEach((h, idx) => { if (h && !(h in data)) data[h] = cells[idx] ?? ''; });
    rows.push({ rowNumber: i + 2, data });
  });
  return finish({ format, headers: [...new Set(headers.filter(Boolean))], rows, hasGeometry: false, geometryProblems: 0 });
}

/** Turns GeoJSON features into rows. Only the small per-parcel summary (centre point, area) is kept from each
 *  geometry, so large layers do not have to sit in memory as polygons. */
export function featureRows(features: any[], offset = 0): { rows: SourceRow[]; headers: string[]; problems: number } {
  const headers = new Set<string>();
  let problems = 0;
  const rows: SourceRow[] = features.map((f, i) => {
    const data: Record<string, string> = {};
    for (const [k, v] of Object.entries(f?.properties ?? {})) { headers.add(k); data[k] = str(v); }
    let geo: GeoStats | undefined;
    try { geo = geometryStats(f?.geometry) ?? undefined; } catch (e) { if (!(e instanceof GeometryError)) throw e; }
    if (!geo) problems++;
    return { rowNumber: offset + i + 1, data, geo };
  });
  return { rows, headers: [...headers], problems };
}

function fromFeatures(features: any[], format: 'geojson' | 'shapefile'): SourceTable {
  const { rows, headers, problems } = featureRows(features);
  if (rows.length && problems === rows.length) {
    throw new AppError(400, 'No usable geometry found. Coordinates must be WGS84 lat/lng; export from the GIS as WGS84 GeoJSON, or include the .prj file in a shapefile zip.');
  }
  return finish({ format, headers, rows, hasGeometry: rows.length > problems, geometryProblems: problems });
}

function finish(t: SourceTable): SourceTable {
  if (t.rows.length === 0) throw new AppError(400, 'The file has no data rows');
  if (t.rows.length > MAX_ROWS) throw new AppError(400, `Too many rows (${t.rows.length}). Maximum is ${MAX_ROWS} per upload; split the file by LGA.`);
  return t;
}

/** Reads CSV, Excel, GeoJSON or a zipped shapefile into one common shape. */
export async function readSource(buffer: Buffer, filename: string): Promise<SourceTable> {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.csv') return fromSheet(await readSheet(buffer, ext), 'csv');
  if (ext === '.xlsx') return fromSheet(await readSheet(buffer, ext), 'xlsx');

  if (ext === '.geojson' || ext === '.json') {
    let j: any;
    try { j = JSON.parse(buffer.toString('utf8')); } catch { throw new AppError(400, 'That file is not valid JSON/GeoJSON'); }
    const features = j?.type === 'FeatureCollection' ? j.features : j?.type === 'Feature' ? [j] : Array.isArray(j) ? j : null;
    if (!features) throw new AppError(400, 'Expected a GeoJSON FeatureCollection');
    return fromFeatures(features, 'geojson');
  }

  if (ext === '.zip') {
    try {
      const { default: shp } = await import('shpjs'); // reads .shp/.dbf and reprojects using the .prj
      const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
      const out: any = await shp(ab);
      const layers: any[] = Array.isArray(out) ? out : [out];
      return fromFeatures(layers.flatMap((l) => l?.features ?? []), 'shapefile');
    } catch (e: any) {
      if (e instanceof AppError) throw e;
      throw new AppError(400, `Could not read the shapefile zip (${e?.message ?? 'unknown error'}). The zip needs the .shp and .dbf files, plus the .prj if the data is not in lat/lng.`);
    }
  }
  throw new AppError(400, 'Unsupported file type. Upload .csv, .xlsx, .geojson or a zipped shapefile (.zip).');
}
