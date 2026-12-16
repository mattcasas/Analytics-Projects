import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LandMask } from '../src/sim/landmask';
import type { Scenario } from '../src/sim/types';

export function loadMask(): LandMask {
  const buf = readFileSync(join(__dirname, '../src/data/landmask.bin'));
  return LandMask.fromPacked(new Uint8Array(buf));
}

export function loadScenario(id: string): Scenario {
  return JSON.parse(readFileSync(join(__dirname, `../src/data/scenarios/${id}.json`), 'utf8'));
}

/** A small open-ocean scenario for hand-checkable tests. */
export function baseScenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    id: 'test',
    name: 'Test',
    description: '',
    marking: 'TEST',
    startTime: '2027-01-01T00:00:00Z',
    durationDays: 10,
    stepMinutes: 15,
    seed: 1,
    policy: {
      refuelThreshold: 0.6,
      reserveFraction: 0.2,
      clfReloadThreshold: 0.25,
      receiverPatrolKts: 12,
      receiverTransitKts: 18,
      clfTransitKts: 15,
      clfStationKts: 10,
      unrepApproachHrs: 0.5,
      unrepBreakawayHrs: 0.25,
      depotPortHrs: 12,
      opTempoMultiplier: 1,
      pumpRateMultiplier: 1,
    },
    view: { center: { lat: 0, lon: 0 }, zoom: 3 },
    zones: [
      {
        id: 'z1',
        name: 'Zone',
        kind: 'clf',
        polygon: [
          { lat: -10, lon: -10 },
          { lat: -10, lon: 10 },
          { lat: 10, lon: 10 },
          { lat: 10, lon: -10 },
        ],
      },
    ],
    depots: [],
    clfShips: [],
    receivers: [],
    ...overrides,
  };
}
