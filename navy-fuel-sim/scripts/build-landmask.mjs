// Builds the static geography files the app ships with:
//   src/data/land.geojson   - simplified land polygons for drawing the map
//   src/data/landmask.bin   - 0.25 degree land/water grid used for ship routing
//
// Source: Natural Earth 1:50m land (public domain). Run with `npm run build:data`.
// The outputs are committed, so a normal build never needs network access.
import { writeFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_URL =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_land.geojson';
const CACHE = join(ROOT, 'scripts', '.cache', 'ne_50m_land.geojson');

// Must match src/sim/landmask.ts
const RES = 0.25;
const COLS = 360 / RES;
const ROWS = 180 / RES;

// Narrow passages that a 0.25 degree grid closes off. Each cell listed here is forced to water.
// [lat, lon, label]
const FORCE_WATER = [
  [1.2, 103.85, 'Singapore Strait'],
  [1.1, 104.1, 'Singapore Strait east'],
  [1.25, 103.6, 'Singapore Strait west'],
  [26.55, 56.45, 'Strait of Hormuz'],
  [12.6, 43.35, 'Bab el-Mandeb'],
  [-8.75, 115.75, 'Lombok Strait'],
  [-6.0, 105.8, 'Sunda Strait'],
  [36.0, -5.5, 'Strait of Gibraltar'],
];

// Canals: force a continuous line of water cells between two endpoints. [lat1, lon1, lat2, lon2, label]
const FORCE_WATER_LINES = [
  [31.3, 32.32, 29.9, 32.55, 'Suez Canal'],
  [9.4, -79.92, 8.85, -79.5, 'Panama Canal'],
];

async function loadSource() {
  if (existsSync(CACHE)) return JSON.parse(readFileSync(CACHE, 'utf8'));
  console.log('Downloading Natural Earth land polygons...');
  const res = await fetch(SRC_URL);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const text = await res.text();
  mkdirSync(dirname(CACHE), { recursive: true });
  writeFileSync(CACHE, text);
  return JSON.parse(text);
}

function polygonsOf(geometry) {
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

// Even-odd scanline fill at each row's center latitude; a cell is land if its center is inside.
function rasterize(features) {
  const mask = new Uint8Array(COLS * ROWS);
  for (const f of features) {
    for (const rings of polygonsOf(f.geometry)) {
      let minLat = 90, maxLat = -90;
      for (const [, lat] of rings[0]) {
        minLat = Math.min(minLat, lat);
        maxLat = Math.max(maxLat, lat);
      }
      const r0 = Math.max(0, Math.floor((minLat + 90) / RES));
      const r1 = Math.min(ROWS - 1, Math.ceil((maxLat + 90) / RES));
      for (let r = r0; r <= r1; r++) {
        const lat = -90 + (r + 0.5) * RES;
        const xs = [];
        for (const ring of rings) {
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [x1, y1] = ring[i];
            const [x2, y2] = ring[j];
            if (y1 > lat !== y2 > lat) xs.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1));
          }
        }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const c0 = Math.ceil((xs[k] + 180) / RES - 0.5);
          const c1 = Math.floor((xs[k + 1] + 180) / RES - 0.5);
          for (let c = c0; c <= c1; c++) mask[r * COLS + ((c + COLS) % COLS)] = 1;
        }
      }
    }
  }
  for (const [lat, lon] of FORCE_WATER) {
    const r = Math.floor((lat + 90) / RES);
    const c = Math.floor((lon + 180) / RES);
    mask[r * COLS + c] = 0;
  }
  for (const [lat1, lon1, lat2, lon2] of FORCE_WATER_LINES) {
    const steps = Math.ceil(Math.max(Math.abs(lat2 - lat1), Math.abs(lon2 - lon1)) / (RES / 4));
    for (let i = 0; i <= steps; i++) {
      const lat = lat1 + ((lat2 - lat1) * i) / steps;
      const lon = lon1 + ((lon2 - lon1) * i) / steps;
      mask[Math.floor((lat + 90) / RES) * COLS + Math.floor((lon + 180) / RES)] = 0;
    }
  }
  return mask;
}

function packBits(mask) {
  const out = new Uint8Array(Math.ceil(mask.length / 8));
  for (let i = 0; i < mask.length; i++) if (mask[i]) out[i >> 3] |= 1 << (i & 7);
  return out;
}

function roundCoords(coords) {
  return Array.isArray(coords[0])
    ? coords.map(roundCoords)
    : coords.map((v) => Math.round(v * 100) / 100);
}

const src = await loadSource();
const mask = rasterize(src.features);
writeFileSync(join(ROOT, 'src/data/landmask.bin'), packBits(mask));

const land = {
  type: 'FeatureCollection',
  features: src.features.map((f) => ({
    type: 'Feature',
    properties: {},
    geometry: { type: f.geometry.type, coordinates: roundCoords(f.geometry.coordinates) },
  })),
};
writeFileSync(join(ROOT, 'src/data/land.geojson'), JSON.stringify(land));

const landCells = mask.reduce((a, b) => a + b, 0);
console.log(`landmask: ${COLS}x${ROWS} cells, ${((100 * landCells) / mask.length).toFixed(1)}% land`);
