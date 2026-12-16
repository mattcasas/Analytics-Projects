// Turns raw run statistics into the numbers and sentences shown to planners and leadership.

import type { Simulation } from './engine';
import type { FuelType } from './types';

export interface ShipSummary {
  id: string;
  name: string;
  classId: string;
  onStationPct: number;
  offStationHrs: number;
  avgQueueWaitHrs: number;
  clfRefuels: number;
  depotVisits: number;
  minFuelPct: number;
  hoursTankEmpty: number;
  stranded: boolean;
}

export interface ClfSummary {
  id: string;
  name: string;
  classId: string;
  utilizationPct: number;
  onStationPct: number;
  customers: number;
  depotTrips: number;
  deliveredBbl: Record<FuelType, number>;
}

export interface RunSummary {
  days: number;
  fleetOnStationPct: number;
  avgOffStationHrsPerShipWeek: number;
  avgQueueWaitHrs: number;
  totalClfRefuels: number;
  depotDiversions: number;
  strandedShips: number;
  shipsWithEmptyTank: number;
  lowestFuelPct: number;
  lowestFuelShip: string;
  ships: ShipSummary[];
  clfs: ClfSummary[];
  headlines: string[];
}

const pct = (x: number) => Math.round(1000 * x) / 10;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function summarize(sim: Simulation): RunSummary {
  const hours = sim.t;
  const ships: ShipSummary[] = sim.receivers.map((r) => {
    const on = r.stats.hoursByState.ON_STATION;
    return {
      id: r.spec.id,
      name: r.spec.name,
      classId: r.cls.id,
      onStationPct: pct(on / hours),
      offStationHrs: hours - on,
      avgQueueWaitHrs: avg(r.stats.queueWaits),
      clfRefuels: r.stats.clfRefuels,
      depotVisits: r.stats.depotVisits,
      minFuelPct: pct(r.stats.minFuelFraction),
      hoursTankEmpty: r.stats.hoursTankEmpty,
      stranded: r.stats.hoursByState.DEAD_IN_WATER > 0,
    };
  });

  const clfs: ClfSummary[] = sim.clfs.map((c) => {
    const on = c.stats.hoursByState.ON_STATION;
    return {
      id: c.spec.id,
      name: c.spec.name,
      classId: c.cls.id,
      utilizationPct: on > 0 ? pct(c.stats.busyStationHours / (c.cls.stations * on)) : 0,
      onStationPct: pct(on / hours),
      customers: c.stats.customers,
      depotTrips: c.stats.depotTrips,
      deliveredBbl: { ...c.stats.deliveredBbl },
    };
  });

  const totalOn = sim.receivers.reduce((a, r) => a + r.stats.hoursByState.ON_STATION, 0);
  const fleetOnStation = sim.receivers.length ? totalOn / (hours * sim.receivers.length) : 1;
  const allWaits = sim.receivers.flatMap((r) => r.stats.queueWaits);
  const lowest = ships.reduce<ShipSummary | null>((m, s) => (!m || s.minFuelPct < m.minFuelPct ? s : m), null);

  const summary: RunSummary = {
    days: hours / 24,
    fleetOnStationPct: pct(fleetOnStation),
    avgOffStationHrsPerShipWeek: ships.length ? (avg(ships.map((s) => s.offStationHrs)) / hours) * 168 : 0,
    avgQueueWaitHrs: avg(allWaits),
    totalClfRefuels: ships.reduce((a, s) => a + s.clfRefuels, 0),
    depotDiversions: ships.reduce((a, s) => a + s.depotVisits, 0),
    strandedShips: ships.filter((s) => s.stranded).length,
    shipsWithEmptyTank: ships.filter((s) => s.hoursTankEmpty > 0 && !s.stranded).length,
    lowestFuelPct: lowest?.minFuelPct ?? 100,
    lowestFuelShip: lowest?.name ?? '',
    ships,
    clfs,
    headlines: [],
  };
  summary.headlines = headlines(summary);
  return summary;
}

function headlines(s: RunSummary): string[] {
  const out: string[] = [];
  const days = Math.round(s.days);
  if (s.strandedShips > 0) {
    out.push(`${s.strandedShips} ship${s.strandedShips > 1 ? 's' : ''} ran out of fuel during the ${days}-day period.`);
  } else {
    out.push(`No ship ran out of fuel during the ${days}-day period.`);
  }
  if (s.shipsWithEmptyTank > 0) {
    out.push(`${s.shipsWithEmptyTank} ship${s.shipsWithEmptyTank > 1 ? 's' : ''} emptied a tank (e.g. aviation fuel) at some point and could not fully operate.`);
  }
  out.push(
    `The fleet spent ${s.fleetOnStationPct}% of its time on station; each ship averaged ` +
      `${s.avgOffStationHrsPerShipWeek.toFixed(1)} hours per week away refueling.`,
  );
  if (s.totalClfRefuels > 0) {
    out.push(`${s.totalClfRefuels} underway refuelings; ships waited ${s.avgQueueWaitHrs.toFixed(1)} hours on average for a CLF ship.`);
  }
  if (s.depotDiversions > 0) {
    out.push(`${s.depotDiversions} time${s.depotDiversions > 1 ? 's' : ''} a ship had to divert to a port because no CLF ship was reachable.`);
  }
  const busiest = [...s.clfs].sort((a, b) => b.utilizationPct - a.utilizationPct)[0];
  if (busiest) {
    const verdict =
      busiest.utilizationPct >= 85 ? 'a likely bottleneck' : busiest.utilizationPct >= 60 ? 'busy but keeping up' : 'has spare capacity';
    out.push(`Busiest CLF ship: ${busiest.name}, refueling ${busiest.utilizationPct}% of its time on station (${verdict}).`);
  }
  out.push(`Lowest fuel level reached: ${s.lowestFuelPct}% (${s.lowestFuelShip}).`);
  return out;
}
