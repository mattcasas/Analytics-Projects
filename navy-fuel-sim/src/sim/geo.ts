// Spherical geometry helpers. All distances are nautical miles, angles are degrees.
// Positions are always measured on the globe, never on the flat map, so the
// Web Mercator display distortion never affects simulation results.

export interface LatLon {
  lat: number;
  lon: number;
}

export const EARTH_RADIUS_NM = 3440.065;
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export function normalizeLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function distanceNm(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * D2R;
  const dLon = (b.lon - a.lon) * D2R;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * D2R) * Math.cos(b.lat * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Point a fraction `f` (0..1) of the way along the great circle from a to b. */
export function interpolate(a: LatLon, b: LatLon, f: number): LatLon {
  const d = distanceNm(a, b) / EARTH_RADIUS_NM;
  if (d < 1e-9) return { lat: a.lat, lon: a.lon };
  const A = Math.sin((1 - f) * d) / Math.sin(d);
  const B = Math.sin(f * d) / Math.sin(d);
  const lat1 = a.lat * D2R, lon1 = a.lon * D2R;
  const lat2 = b.lat * D2R, lon2 = b.lon * D2R;
  const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
  const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
  const z = A * Math.sin(lat1) + B * Math.sin(lat2);
  return {
    lat: Math.atan2(z, Math.sqrt(x * x + y * y)) * R2D,
    lon: normalizeLon(Math.atan2(y, x) * R2D),
  };
}

export function pathLengthNm(path: LatLon[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += distanceNm(path[i - 1], path[i]);
  return total;
}

/** Ray-casting point-in-polygon on lat/lon vertices (fine for zone-sized polygons). */
export function pointInPolygon(p: LatLon, ring: LatLon[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (a.lat > p.lat !== b.lat > p.lat) {
      const x = a.lon + ((p.lat - a.lat) * (b.lon - a.lon)) / (b.lat - a.lat);
      if (p.lon < x) inside = !inside;
    }
  }
  return inside;
}
