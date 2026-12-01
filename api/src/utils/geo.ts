export interface GeoStats { lat: number; lng: number; areaSqm: number }
export class GeometryError extends Error {}

const RAD = Math.PI / 180;

function check(p: number[]) {
  if (!Array.isArray(p) || !(Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)) {
    throw new GeometryError('coordinates are not WGS84 lat/lng (looks projected)');
  }
}

/** Centre point (bounding-box centre) and approximate area (m²) of a GeoJSON geometry in WGS84.
 *  Area uses a local flat projection, accurate to well under 1% at plot scale. */
export function geometryStats(g: any): GeoStats | null {
  if (!g || !g.type) return null;
  if (g.type === 'Point') {
    check(g.coordinates);
    return { lng: g.coordinates[0], lat: g.coordinates[1], areaSqm: 0 };
  }
  const polys: number[][][][] = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  if (!polys.length) return null;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const poly of polys) for (const ring of poly) for (const p of ring) {
    check(p);
    minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
  }
  const lng0 = (minX + maxX) / 2, lat0 = (minY + maxY) / 2;
  const kx = Math.cos(lat0 * RAD) * 111_320, ky = 110_540;
  const ringArea = (ring: number[][]) => {
    let s = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      s += (a[0] - lng0) * kx * ((b[1] - lat0) * ky) - (b[0] - lng0) * kx * ((a[1] - lat0) * ky);
    }
    return s / 2;
  };
  let area = 0;
  for (const poly of polys) {
    const outer = Math.abs(ringArea(poly[0]));
    const holes = poly.slice(1).reduce((n, r) => n + Math.abs(ringArea(r)), 0);
    area += Math.max(0, outer - holes);
  }
  return { lat: lat0, lng: lng0, areaSqm: Math.round(area * 10) / 10 };
}
