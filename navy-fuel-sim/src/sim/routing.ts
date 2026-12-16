// Ocean routing: finds a water-only path between two points.
//
// Strategy: if the straight great-circle line is all water, use it. Otherwise run A* over the
// 0.25 degree grid (8 neighbours, wraps across the antimeridian), then "string-pull" the result
// so the path is a few long straight legs instead of a staircase of grid cells.

import type { LatLon } from './geo';
import { distanceNm, interpolate, pathLengthNm } from './geo';
import { COLS, LandMask, RES, ROWS } from './landmask';

export interface Route {
  /** Waypoints from origin to destination, inclusive. */
  path: LatLon[];
  lengthNm: number;
}

export interface Router {
  /** Returns null when no water path exists (e.g. a point in a landlocked sea). */
  route(from: LatLon, to: LatLon): Route | null;
}

/** Straight great-circle routes that ignore land. For tests and quick what-ifs. */
export class OpenOceanRouter implements Router {
  route(from: LatLon, to: LatLon): Route {
    return { path: [from, to], lengthNm: distanceNm(from, to) };
  }
}

const LOS_SAMPLE_NM = 5;
const MAX_EXPANSIONS = 3_000_000;

export class GridRouter implements Router {
  private readonly mask: LandMask;
  private readonly cache = new Map<string, LatLon[] | null>();
  private readonly g: Float64Array;
  private readonly parent: Int32Array;
  private readonly seen: Uint32Array;
  private readonly closed: Uint32Array;
  private generation = 0;
  private heapCells: Int32Array = new Int32Array(1 << 16);
  private heapF: Float64Array = new Float64Array(1 << 16);
  private heapSize = 0;
  /** Step cost (nm) to the east/west neighbour, per row. */
  private readonly ewCost: Float64Array;
  private readonly nsCost = RES * 60;

  constructor(mask: LandMask) {
    this.mask = mask;
    const n = COLS * ROWS;
    this.g = new Float64Array(n);
    this.parent = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.ewCost = new Float64Array(ROWS);
    for (let r = 0; r < ROWS; r++) {
      const lat = -90 + (r + 0.5) * RES;
      this.ewCost[r] = RES * 60 * Math.cos((lat * Math.PI) / 180);
    }
  }

  route(from: LatLon, to: LatLon): Route | null {
    const fromCell = this.mask.nearestWaterCell(from);
    const toCell = this.mask.nearestWaterCell(to);
    if (fromCell < 0 || toCell < 0) return null;
    const a = this.mask.isWater(from) ? from : this.mask.centerOf(fromCell);
    const b = this.mask.isWater(to) ? to : this.mask.centerOf(toCell);

    let interior: LatLon[] | null;
    if (this.lineOfSight(a, b)) {
      interior = [];
    } else {
      const key = `${fromCell}:${toCell}`;
      if (!this.cache.has(key)) this.cache.set(key, this.searchAndSimplify(fromCell, toCell));
      interior = this.cache.get(key)!;
      if (interior === null) return null;
    }
    const path = dedupe([from, a, ...interior, b, to]);
    return { path, lengthNm: pathLengthNm(path) };
  }

  /** True if the great-circle segment a-b crosses only water. */
  lineOfSight(a: LatLon, b: LatLon): boolean {
    const steps = Math.ceil(distanceNm(a, b) / LOS_SAMPLE_NM);
    for (let i = 1; i < steps; i++) {
      if (!this.mask.isWater(interpolate(a, b, i / steps))) return false;
    }
    return true;
  }

  private searchAndSimplify(start: number, goal: number): LatLon[] | null {
    const cells = this.aStar(start, goal);
    if (!cells) return null;
    const pts = cells.map((c) => this.mask.centerOf(c));
    // String-pull: from each anchor, jump to the farthest point still in line of sight.
    const out: LatLon[] = [pts[0]];
    let anchor = 0;
    while (anchor < pts.length - 1) {
      let next = anchor + 1;
      for (let j = pts.length - 1; j > next; j--) {
        if (this.lineOfSight(pts[anchor], pts[j])) {
          next = j;
          break;
        }
      }
      out.push(pts[next]);
      anchor = next;
    }
    return out;
  }

  private aStar(start: number, goal: number): number[] | null {
    const gen = ++this.generation;
    const { g, parent, seen, closed, mask } = this;
    const goalPt = mask.centerOf(goal);
    this.heapSize = 0;
    g[start] = 0;
    parent[start] = -1;
    seen[start] = gen;
    this.push(start, distanceNm(mask.centerOf(start), goalPt));

    let expansions = 0;
    while (this.heapSize > 0) {
      const cur = this.pop();
      if (closed[cur] === gen) continue;
      closed[cur] = gen;
      if (cur === goal) break;
      if (++expansions > MAX_EXPANSIONS) return null;

      const r = Math.floor(cur / COLS);
      const c = cur % COLS;
      for (let dr = -1; dr <= 1; dr++) {
        const nr = r + dr;
        if (nr < 0 || nr >= ROWS) continue;
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nb = nr * COLS + ((c + dc + COLS) % COLS);
          if (mask.cells[nb] !== 0 || closed[nb] === gen) continue;
          const ew = dc === 0 ? 0 : (this.ewCost[r] + this.ewCost[nr]) / 2;
          const ns = dr === 0 ? 0 : this.nsCost;
          const ng = g[cur] + Math.sqrt(ew * ew + ns * ns);
          if (seen[nb] !== gen || ng < g[nb]) {
            seen[nb] = gen;
            g[nb] = ng;
            parent[nb] = cur;
            this.push(nb, ng + distanceNm(mask.centerOf(nb), goalPt));
          }
        }
      }
    }
    if (closed[goal] !== gen) return null;
    const cells: number[] = [];
    for (let c = goal; c !== -1; c = parent[c]) cells.push(c);
    return cells.reverse();
  }

  // Binary min-heap keyed on f = g + h.
  private push(cell: number, f: number): void {
    if (this.heapSize === this.heapCells.length) {
      const cells = new Int32Array(this.heapSize * 2);
      const fs = new Float64Array(this.heapSize * 2);
      cells.set(this.heapCells);
      fs.set(this.heapF);
      this.heapCells = cells;
      this.heapF = fs;
    }
    let i = this.heapSize++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.heapF[p] <= f) break;
      this.heapCells[i] = this.heapCells[p];
      this.heapF[i] = this.heapF[p];
      i = p;
    }
    this.heapCells[i] = cell;
    this.heapF[i] = f;
  }

  private pop(): number {
    const top = this.heapCells[0];
    const lastCell = this.heapCells[--this.heapSize];
    const lastF = this.heapF[this.heapSize];
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= this.heapSize) break;
      if (child + 1 < this.heapSize && this.heapF[child + 1] < this.heapF[child]) child++;
      if (this.heapF[child] >= lastF) break;
      this.heapCells[i] = this.heapCells[child];
      this.heapF[i] = this.heapF[child];
      i = child;
    }
    this.heapCells[i] = lastCell;
    this.heapF[i] = lastF;
    return top;
  }
}

function dedupe(path: LatLon[]): LatLon[] {
  return path.filter((p, i) => i === 0 || distanceNm(p, path[i - 1]) > 0.01);
}
