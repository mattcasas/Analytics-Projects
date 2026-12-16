// Reads ship positions out of a recording, interpolating between hourly frames for smooth playback.

import type { LatLon } from '../sim/geo';
import { RECEIVER_STATES } from '../sim/engine';
import type { Recording, ShipMeta } from '../sim/recorder';

export interface ShipFrame {
  meta: ShipMeta;
  index: number;
  lat: number;
  lon: number;
  fuel: number;
  state: number;
  dead: boolean;
  target: LatLon | null;
}

const DEAD = RECEIVER_STATES.indexOf('DEAD_IN_WATER');

function lerpLon(a: number, b: number, f: number): number {
  let d = b - a;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return a + d * f;
}

/** Ship states at fractional frame `t` (frame units, i.e. hours / frameHours). */
export function shipsAt(rec: Recording, t: number): ShipFrame[] {
  const n = rec.ships.length;
  const f0 = Math.max(0, Math.min(rec.frames - 1, Math.floor(t)));
  const f1 = Math.min(rec.frames - 1, f0 + 1);
  const w = Math.max(0, Math.min(1, t - f0));
  return rec.ships.map((meta, i) => {
    const a = f0 * n + i;
    const b = f1 * n + i;
    const state = rec.state[a];
    const tLat = rec.targetLat[a];
    return {
      meta,
      index: i,
      lat: rec.lat[a] + (rec.lat[b] - rec.lat[a]) * w,
      lon: lerpLon(rec.lon[a], rec.lon[b], w),
      fuel: rec.fuel[a] + (rec.fuel[b] - rec.fuel[a]) * w,
      state,
      dead: meta.kind === 'receiver' && state === DEAD,
      target: Number.isNaN(tLat) ? null : { lat: tLat, lon: rec.targetLon[a] },
    };
  });
}

/** Where a ship has been up to frame `t`, with longitudes unwrapped so the line never jumps. */
export function trackOf(rec: Recording, ship: number, t: number): [number, number][] {
  const n = rec.ships.length;
  const out: [number, number][] = [];
  let prev = rec.lon[ship];
  for (let f = 0; f <= Math.min(rec.frames - 1, Math.floor(t)); f++) {
    const lon = lerpLon(prev, rec.lon[f * n + ship], 1);
    out.push([lon, rec.lat[f * n + ship]]);
    prev = lon;
  }
  return out;
}

export function fuelSeries(rec: Recording, ship: number): number[] {
  const n = rec.ships.length;
  return Array.from({ length: rec.frames }, (_, f) => rec.fuel[f * n + ship]);
}
