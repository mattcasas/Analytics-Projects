// Plain-English wording for everything the engine reports.

import { CLF_STATES, RECEIVER_STATES } from '../sim/engine';
import type { ShipMeta } from '../sim/recorder';

const RECEIVER_LABELS: Record<(typeof RECEIVER_STATES)[number], string> = {
  ON_STATION: 'On station',
  TRANSIT_TO_CLF: 'Heading to a CLF ship',
  QUEUED: 'Waiting to refuel',
  UNREP: 'Refueling at sea',
  TRANSIT_TO_DEPOT: 'Diverting to port',
  IN_PORT: 'Refueling in port',
  RETURNING: 'Returning to station',
  DEAD_IN_WATER: 'Out of fuel',
};

const CLF_LABELS: Record<(typeof CLF_STATES)[number], string> = {
  ON_STATION: 'On station',
  TRANSIT_TO_DEPOT: 'Heading to port to reload',
  IN_PORT: 'Reloading in port',
  RETURNING: 'Returning to station',
};

export function stateLabel(ship: ShipMeta, code: number): string {
  return ship.kind === 'clf' ? CLF_LABELS[CLF_STATES[code]] : RECEIVER_LABELS[RECEIVER_STATES[code]];
}

/** "D+3 14:00" style elapsed time, the way exercise timelines are usually written. */
export function formatElapsed(hours: number): string {
  const d = Math.floor(hours / 24);
  const h = Math.floor(hours % 24);
  return `D+${d} ${String(h).padStart(2, '0')}:00`;
}

export function formatClock(startIso: string, hours: number): string {
  const t = new Date(new Date(startIso).getTime() + hours * 3600_000);
  const dd = String(t.getUTCDate()).padStart(2, '0');
  const mon = t.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const hh = String(t.getUTCHours()).padStart(2, '0');
  return `${dd} ${mon} ${hh}00Z`;
}

export function fuelLevel(fraction: number): 'good' | 'caution' | 'critical' {
  if (fraction >= 0.6) return 'good';
  if (fraction >= 0.3) return 'caution';
  return 'critical';
}
