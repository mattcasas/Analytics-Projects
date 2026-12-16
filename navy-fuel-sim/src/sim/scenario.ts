// Scenario checks and what-if overrides.

import { pointInPolygon } from './geo';
import type { LandMask } from './landmask';
import { findClfClass, findReceiverClass } from './shipClasses';
import type { Policy, Scenario } from './types';

export interface Issue {
  level: 'error' | 'warning';
  message: string;
}

/** Plain-English problems with a scenario. Errors stop a run; warnings are shown to the user. */
export function validateScenario(s: Scenario, mask?: LandMask): Issue[] {
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ level: 'error', message });
  const warn = (message: string) => issues.push({ level: 'warning', message });

  const ids = new Set<string>();
  for (const x of [...s.zones, ...s.depots, ...s.clfShips, ...s.receivers]) {
    if (ids.has(x.id)) err(`The id "${x.id}" is used more than once.`);
    ids.add(x.id);
  }
  if (s.durationDays <= 0) err('Duration must be more than zero days.');
  if (s.stepMinutes <= 0 || s.stepMinutes > 60) err('Time step must be between 1 and 60 minutes.');

  const p = s.policy;
  if (p.reserveFraction >= p.refuelThreshold) {
    warn('The fuel reserve is at or above the refuel threshold, so ships may never find a reachable source.');
  }
  for (const k of ['receiverPatrolKts', 'receiverTransitKts', 'clfTransitKts'] as const) {
    if (p[k] <= 0) err(`Policy "${k}" must be a positive speed.`);
  }

  for (const c of s.clfShips) {
    if (!findClfClass(c.classId)) err(`${c.name}: unknown CLF class "${c.classId}".`);
    const zone = s.zones.find((z) => z.id === c.zoneId);
    if (!zone) err(`${c.name}: assigned to zone "${c.zoneId}", which does not exist.`);
    else if (!pointInPolygon(c.station, zone.polygon)) warn(`${c.name}: station is outside its zone "${zone.name}".`);
    if (mask && !mask.isWater(c.station)) warn(`${c.name}: station is on land.`);
  }
  for (const r of s.receivers) {
    if (!findReceiverClass(r.classId)) err(`${r.name}: unknown ship class "${r.classId}".`);
    if (r.patrol.length === 0) err(`${r.name}: needs at least one patrol point.`);
    if (mask && r.patrol.some((pt) => !mask.isWater(pt))) warn(`${r.name}: a patrol point is on land.`);
  }
  if (s.clfShips.length > 0 && !s.depots.some((d) => d.access !== 'navy-only')) {
    err('No depot accepts CLF ships, so they can never reload.');
  }
  return issues;
}

/** Knobs a user can turn without editing the scenario file. */
export interface Overrides {
  durationDays?: number;
  seed?: number;
  policy?: Partial<Policy>;
}

export function applyOverrides(s: Scenario, o: Overrides): Scenario {
  return {
    ...s,
    durationDays: o.durationDays ?? s.durationDays,
    seed: o.seed ?? s.seed,
    policy: { ...s.policy, ...o.policy },
  };
}
