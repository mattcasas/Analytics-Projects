// The routing grid: a 0.25 degree land/water bitmap built by scripts/build-landmask.mjs.

import type { LatLon } from './geo';
import { normalizeLon } from './geo';

export const RES = 0.25;
export const COLS = 360 / RES;
export const ROWS = 180 / RES;
/** Cells poleward of this latitude are treated as impassable (sea ice / out of scope). */
export const MAX_ABS_LAT = 75;

export class LandMask {
  /** 1 = land (or impassable), 0 = navigable water. One byte per cell for fast lookups. */
  readonly cells: Uint8Array;

  constructor(cells: Uint8Array) {
    if (cells.length !== COLS * ROWS) throw new Error('Land mask has the wrong size');
    this.cells = cells;
    const r0 = Math.floor((90 - MAX_ABS_LAT) / RES);
    this.cells.fill(1, 0, r0 * COLS);
    this.cells.fill(1, (ROWS - r0) * COLS);
  }

  static fromPacked(packed: Uint8Array): LandMask {
    const cells = new Uint8Array(COLS * ROWS);
    for (let i = 0; i < cells.length; i++) cells[i] = (packed[i >> 3] >> (i & 7)) & 1;
    return new LandMask(cells);
  }

  /** A mask with no land at all. Useful for tests and hand calculations. */
  static allWater(): LandMask {
    return new LandMask(new Uint8Array(COLS * ROWS));
  }

  cellOf(p: LatLon): number {
    const r = Math.min(ROWS - 1, Math.max(0, Math.floor((p.lat + 90) / RES)));
    const c = Math.floor((normalizeLon(p.lon) + 180) / RES) % COLS;
    return r * COLS + c;
  }

  centerOf(cell: number): LatLon {
    const r = Math.floor(cell / COLS);
    const c = cell % COLS;
    return { lat: -90 + (r + 0.5) * RES, lon: -180 + (c + 0.5) * RES };
  }

  isWater(p: LatLon): boolean {
    return this.cells[this.cellOf(p)] === 0;
  }

  /** Nearest water cell to `p` (breadth-first search), or -1 if none within `maxRing` cells. */
  nearestWaterCell(p: LatLon, maxRing = 40): number {
    const start = this.cellOf(p);
    if (this.cells[start] === 0) return start;
    const r0 = Math.floor(start / COLS);
    const c0 = start % COLS;
    for (let ring = 1; ring <= maxRing; ring++) {
      let best = -1;
      let bestD = Infinity;
      for (let dr = -ring; dr <= ring; dr++) {
        for (let dc = -ring; dc <= ring; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
          const r = r0 + dr;
          if (r < 0 || r >= ROWS) continue;
          const cell = r * COLS + ((c0 + dc + COLS) % COLS);
          if (this.cells[cell] !== 0) continue;
          const d = dr * dr + dc * dc;
          if (d < bestD) {
            bestD = d;
            best = cell;
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }
}
