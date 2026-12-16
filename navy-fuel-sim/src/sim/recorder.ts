// Runs a whole scenario and records hourly snapshots so the map can play back and scrub freely.

import type { LatLon } from './geo';
import { CLF_STATES, RECEIVER_STATES, Simulation } from './engine';
import type { RunSummary } from './metrics';
import { summarize } from './metrics';
import type { Router } from './routing';
import type { Scenario, SimEvent } from './types';

export interface ShipMeta {
  id: string;
  name: string;
  classId: string;
  kind: 'receiver' | 'clf';
}

/** Flat typed arrays indexed [frame * ships + ship] so they can be transferred from the worker cheaply. */
export interface Recording {
  frameHours: number;
  frames: number;
  ships: ShipMeta[];
  lat: Float32Array;
  lon: Float32Array;
  /** Lowest tank (receivers) or lowest cargo (CLF ships) as a fraction of capacity. */
  fuel: Float32Array;
  /** Index into RECEIVER_STATES or CLF_STATES depending on ship kind. */
  state: Uint8Array;
  /** Where the ship is heading when it is going to get (or deliver) fuel; NaN otherwise. */
  targetLat: Float32Array;
  targetLon: Float32Array;
  events: SimEvent[];
  summary: RunSummary;
}

export function record(
  scenario: Scenario,
  router: Router,
  onProgress?: (fraction: number) => void,
  frameHours = 1,
): Recording {
  const sim = new Simulation(scenario, router);
  const ships: ShipMeta[] = [
    ...sim.receivers.map((r) => ({ id: r.spec.id, name: r.spec.name, classId: r.cls.id, kind: 'receiver' as const })),
    ...sim.clfs.map((c) => ({ id: c.spec.id, name: c.spec.name, classId: c.cls.id, kind: 'clf' as const })),
  ];
  const n = ships.length;
  const frames = Math.floor(sim.endTime / frameHours) + 1;
  const rec: Recording = {
    frameHours,
    frames,
    ships,
    lat: new Float32Array(frames * n),
    lon: new Float32Array(frames * n),
    fuel: new Float32Array(frames * n),
    state: new Uint8Array(frames * n),
    targetLat: new Float32Array(frames * n),
    targetLon: new Float32Array(frames * n),
    events: sim.events,
    summary: undefined as unknown as RunSummary,
  };

  const snap = (frame: number) => {
    let k = frame * n;
    const put = (pos: LatLon, fuel: number, state: number, target: LatLon | null) => {
      rec.lat[k] = pos.lat;
      rec.lon[k] = pos.lon;
      rec.fuel[k] = fuel;
      rec.state[k] = state;
      rec.targetLat[k] = target ? target.lat : NaN;
      rec.targetLon[k] = target ? target.lon : NaN;
      k++;
    };
    for (const r of sim.receivers) {
      let target: LatLon | null = null;
      if (r.state === 'TRANSIT_TO_CLF' && r.target) target = sim.clfs[r.target.idx].pos;
      if (r.state === 'TRANSIT_TO_DEPOT' && r.target) target = sim.depots[r.target.idx].spec.position;
      put(r.pos, sim.fuelFraction(r), RECEIVER_STATES.indexOf(r.state), target);
    }
    for (const c of sim.clfs) {
      const target = c.state === 'TRANSIT_TO_DEPOT' ? sim.depots[c.depot].spec.position : null;
      put(c.pos, sim.cargoFraction(c), CLF_STATES.indexOf(c.state), target);
    }
  };

  snap(0);
  let frame = 1;
  while (!sim.done) {
    sim.step();
    if (sim.t >= frame * frameHours - 1e-9 && frame < frames) {
      snap(frame++);
      if (onProgress && frame % 24 === 0) onProgress(frame / frames);
    }
  }
  while (frame < frames) snap(frame++);
  rec.summary = summarize(sim);
  return rec;
}
