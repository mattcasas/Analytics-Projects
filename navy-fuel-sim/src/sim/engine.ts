// The simulation engine.
//
// Time advances in fixed steps (scenario.stepMinutes). Each step every ship moves, burns fuel
// and moves through a small state machine. See docs/MODEL.md for the full logic in plain English.
//
// Receiver (Navy ship):
//   ON_STATION -> (a tank below threshold) -> TRANSIT_TO_CLF -> QUEUED -> UNREP -> RETURNING -> ON_STATION
//                                         \-> TRANSIT_TO_DEPOT -> IN_PORT -> RETURNING   (no CLF reachable)
//   Any moving state -> DEAD_IN_WATER if the propulsion tank runs dry.
// CLF ship:
//   ON_STATION (serving the queue) -> (cargo below threshold) -> TRANSIT_TO_DEPOT -> IN_PORT -> RETURNING -> ON_STATION

import type { LatLon } from './geo';
import { distanceNm, interpolate } from './geo';
import { Rng } from './rng';
import type { Router } from './routing';
import { findClfClass, findReceiverClass } from './shipClasses';
import type {
  ClfClass,
  ClfShip,
  Depot,
  FuelType,
  Policy,
  Receiver,
  ReceiverClass,
  Scenario,
  Severity,
  SimEvent,
} from './types';
import { FUEL_TYPES } from './types';

export const RECEIVER_STATES = [
  'ON_STATION',
  'TRANSIT_TO_CLF',
  'QUEUED',
  'UNREP',
  'TRANSIT_TO_DEPOT',
  'IN_PORT',
  'RETURNING',
  'DEAD_IN_WATER',
] as const;
export type ReceiverState = (typeof RECEIVER_STATES)[number];

export const CLF_STATES = ['ON_STATION', 'TRANSIT_TO_DEPOT', 'IN_PORT', 'RETURNING'] as const;
export type ClfState = (typeof CLF_STATES)[number];

/** Rough hours a CLF spends per customer, used only to estimate queue waits when choosing. */
const EST_PUMP_HRS = 4;
/** How many nearest depots a CLF ship considers when it needs to reload. */
const ROUTE_CANDIDATES = 5;
/** After failing to find any fuel source, a ship waits this long before trying again. */
const RETRY_HRS = 6;
/** A tank within this fraction of capacity counts as full (it keeps burning while it fills). */
const FULL_TOLERANCE = 0.01;

type Tanks = Record<FuelType, number>;

interface Movement {
  path: LatLon[];
  /** Index of the next waypoint to reach. */
  next: number;
}

type Target = { kind: 'clf'; idx: number } | { kind: 'depot'; idx: number };

export interface ReceiverRun {
  spec: Receiver;
  cls: ReceiverClass;
  threshold: number;
  state: ReceiverState;
  pos: LatLon;
  move: Movement | null;
  patrolNext: number;
  fuel: Tanks;
  capacity: Tanks;
  target: Target | null;
  phase: 'approach' | 'pump' | 'breakaway' | 'port';
  timer: number;
  retryAt: number;
  stats: ReceiverStats;
}

export interface ReceiverStats {
  hoursByState: Record<ReceiverState, number>;
  clfRefuels: number;
  depotVisits: number;
  minFuelFraction: number;
  hoursBelowThreshold: number;
  hoursTankEmpty: number;
  /** Hours queued at each CLF visit, for averaging. */
  queueWaits: number[];
  queueStart: number;
}

export interface ClfRun {
  spec: ClfShip;
  cls: ClfClass;
  state: ClfState;
  pos: LatLon;
  move: Movement | null;
  cargo: Tanks;
  capacity: Tanks;
  queue: number[];
  serving: number[];
  departing: boolean;
  depot: number;
  timer: number;
  stats: ClfStats;
}

export interface ClfStats {
  hoursByState: Record<ClfState, number>;
  /** Sum over time of stations in use (station-hours). */
  busyStationHours: number;
  deliveredBbl: Tanks;
  customers: number;
  depotTrips: number;
}

interface DepotVisitor {
  kind: 'receiver' | 'clf';
  idx: number;
}

export interface DepotRun {
  spec: Depot;
  inventory: Tanks;
  berthed: DepotVisitor[];
  queue: DepotVisitor[];
  stats: { visits: number; issuedBbl: Tanks };
}

function zeroTanks(): Tanks {
  return { F76: 0, JP5: 0 };
}

function zeroHours<S extends string>(states: readonly S[]): Record<S, number> {
  return Object.fromEntries(states.map((s) => [s, 0])) as Record<S, number>;
}

export function burnPerHour(
  p: { hotelBblPerHr: number; refSpeedKts: number; refBurnBblPerHr: number },
  speedKts: number,
): number {
  return p.hotelBblPerHr + (p.refBurnBblPerHr - p.hotelBblPerHr) * (speedKts / p.refSpeedKts) ** 3;
}

export class Simulation {
  readonly scenario: Scenario;
  readonly policy: Policy;
  readonly dt: number;
  readonly endTime: number;
  readonly receivers: ReceiverRun[];
  readonly clfs: ClfRun[];
  readonly depots: DepotRun[];
  readonly events: SimEvent[] = [];
  t = 0;
  private readonly router: Router;

  constructor(scenario: Scenario, router: Router) {
    this.scenario = scenario;
    this.policy = scenario.policy;
    this.router = router;
    this.dt = scenario.stepMinutes / 60;
    this.endTime = scenario.durationDays * 24;
    const rng = new Rng(scenario.seed);

    this.depots = scenario.depots.map((spec) => {
      const inventory = zeroTanks();
      for (const f of FUEL_TYPES) inventory[f] = spec.inventoryBbl?.[f] ?? Infinity;
      return { spec, inventory, berthed: [], queue: [], stats: { visits: 0, issuedBbl: zeroTanks() } };
    });

    this.clfs = scenario.clfShips.map((spec) => {
      const cls = findClfClass(spec.classId);
      if (!cls) throw new Error(`Unknown CLF class "${spec.classId}" on ${spec.name}`);
      const capacity = zeroTanks();
      const cargo = zeroTanks();
      for (const f of FUEL_TYPES) {
        capacity[f] = cls.cargo[f]?.capacityBbl ?? 0;
        cargo[f] = capacity[f] * (spec.initialCargoFraction ?? 1);
      }
      return {
        spec,
        cls,
        state: 'ON_STATION',
        pos: { ...spec.station },
        move: null,
        cargo,
        capacity,
        queue: [],
        serving: [],
        departing: false,
        depot: -1,
        timer: 0,
        stats: {
          hoursByState: zeroHours(CLF_STATES),
          busyStationHours: 0,
          deliveredBbl: zeroTanks(),
          customers: 0,
          depotTrips: 0,
        },
      };
    });

    this.receivers = scenario.receivers.map((spec) => {
      const cls = findReceiverClass(spec.classId);
      if (!cls) throw new Error(`Unknown ship class "${spec.classId}" on ${spec.name}`);
      const start = spec.initialFuelFraction ?? rng.uniform(0.65, 1);
      const capacity = zeroTanks();
      capacity.F76 = cls.propulsion?.capacityBbl ?? 0;
      capacity.JP5 = cls.aviation?.capacityBbl ?? 0;
      const fuel: Tanks = { F76: capacity.F76 * start, JP5: capacity.JP5 * start };
      return {
        spec,
        cls,
        threshold: spec.refuelThreshold ?? this.policy.refuelThreshold,
        state: 'ON_STATION',
        pos: { ...spec.patrol[0] },
        move: null,
        patrolNext: spec.patrol.length > 1 ? 1 : 0,
        fuel,
        capacity,
        target: null,
        phase: 'approach',
        timer: 0,
        retryAt: 0,
        stats: {
          hoursByState: zeroHours(RECEIVER_STATES),
          clfRefuels: 0,
          depotVisits: 0,
          minFuelFraction: 1,
          hoursBelowThreshold: 0,
          hoursTankEmpty: 0,
          queueWaits: [],
          queueStart: 0,
        },
      };
    });
  }

  get done(): boolean {
    return this.t >= this.endTime - 1e-9;
  }

  run(): void {
    while (!this.done) this.step();
  }

  step(): void {
    for (let i = 0; i < this.clfs.length; i++) this.stepClf(i);
    for (let i = 0; i < this.receivers.length; i++) this.stepReceiver(i);
    for (let i = 0; i < this.depots.length; i++) this.stepDepot(i);
    this.t += this.dt;
  }

  // ---------------------------------------------------------------- helpers

  private log(severity: Severity, text: string, shipId?: string): void {
    this.events.push({ t: this.t, severity, text, shipId });
  }

  /** Moves along the current path. Returns nm actually travelled. */
  private advance(entity: { pos: LatLon; move: Movement | null }, distNm: number): number {
    const m = entity.move;
    if (!m) return 0;
    let remaining = distNm;
    while (remaining > 1e-9 && m.next < m.path.length) {
      const wp = m.path[m.next];
      const d = distanceNm(entity.pos, wp);
      if (d <= remaining) {
        entity.pos = { ...wp };
        remaining -= d;
        m.next++;
      } else {
        entity.pos = interpolate(entity.pos, wp, remaining / d);
        remaining = 0;
      }
    }
    return distNm - remaining;
  }

  private arrived(entity: { move: Movement | null }): boolean {
    return !entity.move || entity.move.next >= entity.move.path.length;
  }

  private setCourse(entity: { pos: LatLon; move: Movement | null }, to: LatLon): boolean {
    const route = this.router.route(entity.pos, to);
    if (!route) return false;
    entity.move = { path: route.path, next: 1 };
    return true;
  }

  /** Distance left on an entity's current path. */
  private remainingNm(e: { pos: LatLon; move: Movement | null }): number {
    const m = e.move;
    if (!m || m.next >= m.path.length) return 0;
    let nm = distanceNm(e.pos, m.path[m.next]);
    for (let k = m.next + 1; k < m.path.length; k++) nm += distanceNm(m.path[k - 1], m.path[k]);
    return nm;
  }

  private canDock(depot: Depot, kind: 'receiver' | 'clf'): boolean {
    if (depot.access === 'all') return true;
    return kind === 'clf' ? depot.access === 'clf-only' : depot.access === 'navy-only';
  }

  // ---------------------------------------------------------------- receivers

  /** Burns fuel for `hours` at the speed implied by covering `distNm` in that time. */
  private receiverBurn(r: ReceiverRun, hours: number, distNm: number): void {
    const tempo = this.policy.opTempoMultiplier;
    if (r.cls.propulsion && r.state !== 'IN_PORT') {
      r.fuel.F76 -= burnPerHour(r.cls.propulsion, distNm / hours) * hours * tempo;
    }
    if (r.cls.aviation && r.state !== 'IN_PORT' && r.state !== 'DEAD_IN_WATER') {
      r.fuel.JP5 -= r.cls.aviation.burnBblPerHr * hours * tempo;
    }
    for (const f of FUEL_TYPES) if (r.fuel[f] < 0) r.fuel[f] = 0;
  }

  /** Lowest tank level as a fraction of capacity (only tanks the ship has). */
  fuelFraction(r: ReceiverRun): number {
    let min = 1;
    for (const f of FUEL_TYPES) if (r.capacity[f] > 0) min = Math.min(min, r.fuel[f] / r.capacity[f]);
    return min;
  }

  /** Fuel types this receiver is short of. */
  private needs(r: ReceiverRun): FuelType[] {
    return FUEL_TYPES.filter((f) => r.capacity[f] - r.fuel[f] > FULL_TOLERANCE * r.capacity[f]);
  }

  /**
   * Can the receiver cover `nm` (plus `waitHrs` on arrival) and still have its reserve in every
   * tank? Aviation fuel counts too, so a nuclear carrier will not cross an ocean for JP-5.
   */
  private reachable(r: ReceiverRun, nm: number, waitHrs = 0): boolean {
    const { reserveFraction, receiverTransitKts: speed, opTempoMultiplier: tempo } = this.policy;
    const hours = nm / speed;
    const p = r.cls.propulsion;
    if (p) {
      const needed = (burnPerHour(p, speed) * hours + burnPerHour(p, this.policy.clfStationKts) * waitHrs) * tempo;
      if (r.fuel.F76 - needed < reserveFraction * p.capacityBbl) return false;
    }
    const a = r.cls.aviation;
    if (a) {
      const needed = a.burnBblPerHr * (hours + waitHrs) * tempo;
      if (r.fuel.JP5 - needed < reserveFraction * a.capacityBbl) return false;
    }
    return true;
  }

  private estWaitHrs(ci: number): number {
    const c = this.clfs[ci];
    const inbound = this.receivers.filter(
      (r) => r.state === 'TRANSIT_TO_CLF' && r.target?.kind === 'clf' && r.target.idx === ci,
    ).length;
    const ahead = c.queue.length + c.serving.length + inbound;
    const service = this.policy.unrepApproachHrs + this.policy.unrepBreakawayHrs + EST_PUMP_HRS;
    return (ahead / c.cls.stations) * service;
  }

  /**
   * Picks where a receiver should get fuel. See docs/MODEL.md "Choosing a fuel source".
   *
   * Ocean routes are expensive, so candidates are routed nearest-first and the search stops once
   * no remaining candidate can beat the best so far. The great-circle distance is a lower bound
   * on the route length, so this gives the same answer as routing every candidate.
   */
  private chooseSource(i: number): void {
    const r = this.receivers[i];
    const needs = this.needs(r);
    const transit = this.policy.receiverTransitKts;
    type Candidate = { target: Target; to: LatLon; gcNm: number; extraHrs: number };
    type Choice = Candidate & { nm: number; score: number };

    const bestReachable = (cands: Candidate[]): Choice | null => {
      const lowerBound = (c: Candidate) => c.gcNm / transit + c.extraHrs;
      let best: Choice | null = null;
      for (const c of [...cands].sort((a, b) => lowerBound(a) - lowerBound(b))) {
        if (best && lowerBound(c) >= best.score) break;
        if (!this.reachable(r, c.gcNm, c.extraHrs)) continue;
        const route = this.router.route(r.pos, c.to);
        if (!route || !this.reachable(r, route.lengthNm, c.extraHrs)) continue;
        const score = route.lengthNm / transit + c.extraHrs;
        if (!best || score < best.score) best = { ...c, nm: route.lengthNm, score };
      }
      return best;
    };

    const clfCands: Candidate[] = [];
    this.clfs.forEach((c, idx) => {
      // A CLF ship on its way back to station counts, with its arrival time added to the wait.
      const available = (c.state === 'ON_STATION' && !c.departing) || c.state === 'RETURNING';
      if (!available || !needs.some((f) => c.cargo[f] > 0)) return;
      const to = c.spec.station;
      const etaHrs = c.state === 'RETURNING' ? this.remainingNm(c) / this.policy.clfTransitKts : 0;
      const gcNm = distanceNm(r.pos, to);
      const extraHrs = Math.max(this.estWaitHrs(idx), etaHrs - gcNm / transit);
      clfCands.push({ target: { kind: 'clf', idx }, to, gcNm, extraHrs });
    });
    const depotCands: Candidate[] = [];
    this.depots.forEach((d, idx) => {
      if (!this.canDock(d.spec, 'receiver') || !needs.some((f) => d.inventory[f] > 0)) return;
      const to = d.spec.position;
      depotCands.push({ target: { kind: 'depot', idx }, to, gcNm: distanceNm(r.pos, to), extraHrs: 0 });
    });

    let choice: Candidate | null = bestReachable(clfCands);
    if (!choice) {
      choice = bestReachable(depotCands);
      if (choice) {
        this.log('warn', `${r.spec.name}: no CLF ship reachable, diverting to ${this.depots[choice.target.idx].spec.name}`, r.spec.id);
      }
    }
    if (!choice) {
      // Nothing reachable with reserve: head for the closest option and hope (it is logged as critical).
      const all = [...clfCands, ...depotCands].sort((a, b) => a.gcNm - b.gcNm);
      choice = all.find((c) => this.router.route(r.pos, c.to)) ?? null;
      if (!choice) {
        this.log('critical', `${r.spec.name}: no fuel source can be reached by sea`, r.spec.id);
        r.retryAt = this.t + RETRY_HRS;
        return;
      }
      this.log('critical', `${r.spec.name}: cannot reach any fuel source with reserve; heading to nearest`, r.spec.id);
    }

    r.target = choice.target;
    r.state = choice.target.kind === 'clf' ? 'TRANSIT_TO_CLF' : 'TRANSIT_TO_DEPOT';
    this.setCourse(r, choice.to);
  }

  private headBackToStation(r: ReceiverRun): void {
    r.target = null;
    r.state = 'RETURNING';
    if (!this.setCourse(r, r.spec.patrol[r.patrolNext])) r.state = 'ON_STATION';
  }

  private stepReceiver(i: number): void {
    const r = this.receivers[i];
    const dt = this.dt;
    const p = this.policy;
    r.stats.hoursByState[r.state] += dt;

    switch (r.state) {
      case 'ON_STATION': {
        if (r.spec.patrol.length > 1) {
          if (!r.move || this.arrived(r)) {
            if (r.move) r.patrolNext = (r.patrolNext + 1) % r.spec.patrol.length;
            this.setCourse(r, r.spec.patrol[r.patrolNext]);
          }
          this.advance(r, p.receiverPatrolKts * dt);
        }
        // Burn at patrol speed even when holding an area: the ship is still steaming.
        this.receiverBurn(r, dt, p.receiverPatrolKts * dt);
        if (this.fuelFraction(r) < r.threshold && this.t >= r.retryAt) this.chooseSource(i);
        break;
      }

      case 'TRANSIT_TO_CLF':
      case 'TRANSIT_TO_DEPOT':
      case 'RETURNING': {
        const moved = this.advance(r, p.receiverTransitKts * dt);
        this.receiverBurn(r, dt, moved);
        if (!this.arrived(r)) break;
        if (r.state === 'RETURNING') {
          r.state = 'ON_STATION';
          r.patrolNext = (r.patrolNext + 1) % r.spec.patrol.length;
          r.move = null;
        } else if (r.target?.kind === 'clf') {
          const c = this.clfs[r.target.idx];
          if ((c.state === 'ON_STATION' && !c.departing) || c.state === 'RETURNING') {
            // Wait at the station for a CLF ship that is still on its way back.
            c.queue.push(i);
            r.state = 'QUEUED';
            r.stats.queueStart = this.t;
          } else {
            r.target = null;
            this.chooseSource(i);
          }
        } else if (r.target?.kind === 'depot') {
          this.depots[r.target.idx].queue.push({ kind: 'receiver', idx: i });
          r.state = 'IN_PORT';
          r.phase = 'port';
          r.timer = -1; // not yet berthed
        }
        break;
      }

      case 'QUEUED':
      case 'UNREP':
        // Steaming in company with the CLF ship at low speed; the CLF drives the transfer.
        if (r.state === 'UNREP' && r.target?.kind === 'clf') r.pos = { ...this.clfs[r.target.idx].pos };
        this.receiverBurn(r, dt, p.clfStationKts * dt);
        break;

      case 'IN_PORT':
        this.receiverBurn(r, dt, 0);
        break;

      case 'DEAD_IN_WATER':
        break;
    }

    const underway =
      r.state === 'ON_STATION' ||
      r.state === 'TRANSIT_TO_CLF' ||
      r.state === 'TRANSIT_TO_DEPOT' ||
      r.state === 'RETURNING';
    if (r.cls.propulsion && r.fuel.F76 <= 0 && underway) {
      r.target = null;
      r.state = 'DEAD_IN_WATER';
      r.move = null;
      this.log('critical', `${r.spec.name} has run out of fuel and is dead in the water`, r.spec.id);
    }

    const frac = this.fuelFraction(r);
    r.stats.minFuelFraction = Math.min(r.stats.minFuelFraction, frac);
    if (frac < r.threshold) r.stats.hoursBelowThreshold += dt;
    if (frac <= 0) r.stats.hoursTankEmpty += dt;
  }

  // ---------------------------------------------------------------- CLF ships

  private clfBurn(c: ClfRun, speedKts: number, hours: number): void {
    if (c.capacity.F76 <= 0) return;
    c.cargo.F76 = Math.max(0, c.cargo.F76 - burnPerHour(c.cls, speedKts) * hours);
  }

  private clfNeedsReload(c: ClfRun): boolean {
    return FUEL_TYPES.some(
      (f) => c.capacity[f] > 0 && c.cargo[f] / c.capacity[f] < this.policy.clfReloadThreshold,
    );
  }

  private stepClf(i: number): void {
    const c = this.clfs[i];
    const dt = this.dt;
    const p = this.policy;
    c.stats.hoursByState[c.state] += dt;

    switch (c.state) {
      case 'ON_STATION': {
        this.clfBurn(c, p.clfStationKts, dt);
        if (!c.departing && this.clfNeedsReload(c)) {
          c.departing = true;
          this.log('info', `${c.spec.name} cargo low; will leave for reload after current customers`, c.spec.id);
          this.turnAwayQueue(c);
        }
        if (!c.departing) {
          while (c.serving.length < c.cls.stations && c.queue.length > 0) {
            const ri = c.queue.shift()!;
            const r = this.receivers[ri];
            r.stats.queueWaits.push(this.t - r.stats.queueStart);
            r.state = 'UNREP';
            r.phase = 'approach';
            r.timer = p.unrepApproachHrs;
            c.serving.push(ri);
          }
        }
        c.stats.busyStationHours += c.serving.length * dt;
        for (const ri of [...c.serving]) this.serve(c, ri);
        if (c.departing && c.serving.length === 0) this.sendClfToDepot(i);
        break;
      }

      case 'TRANSIT_TO_DEPOT':
      case 'RETURNING': {
        this.advance(c, p.clfTransitKts * dt);
        this.clfBurn(c, p.clfTransitKts, dt);
        if (!this.arrived(c)) break;
        c.move = null;
        if (c.state === 'RETURNING') {
          c.state = 'ON_STATION';
          this.log('info', `${c.spec.name} back on station`, c.spec.id);
        } else {
          this.depots[c.depot].queue.push({ kind: 'clf', idx: i });
          c.state = 'IN_PORT';
          c.timer = -1;
        }
        break;
      }

      case 'IN_PORT':
        break;
    }
  }

  /** Advances one receiver's UNREP with this CLF ship by one step. */
  private serve(c: ClfRun, ri: number): void {
    const r = this.receivers[ri];
    const dt = this.dt;
    const p = this.policy;
    if (r.phase === 'approach') {
      r.timer -= dt;
      if (r.timer <= 0) r.phase = 'pump';
      return;
    }
    if (r.phase === 'pump') {
      let pumping = false;
      for (const f of FUEL_TYPES) {
        const rate = c.cls.cargo[f]?.pumpRateBblPerHr ?? 0;
        const want = r.capacity[f] - r.fuel[f];
        if (rate <= 0 || want <= FULL_TOLERANCE * r.capacity[f] || c.cargo[f] <= 0) continue;
        const x = Math.min(rate * p.pumpRateMultiplier * dt, want, c.cargo[f]);
        r.fuel[f] += x;
        c.cargo[f] -= x;
        c.stats.deliveredBbl[f] += x;
        pumping = true;
      }
      if (!pumping) {
        r.phase = 'breakaway';
        r.timer = p.unrepBreakawayHrs;
      }
      return;
    }
    r.timer -= dt;
    if (r.timer <= 0) {
      c.serving.splice(c.serving.indexOf(ri), 1);
      c.stats.customers++;
      r.stats.clfRefuels++;
      this.log('info', `${r.spec.name} completed UNREP with ${c.spec.name} (${Math.round(100 * this.fuelFraction(r))}% fuel)`, r.spec.id);
      this.headBackToStation(r);
    }
  }

  /** Receivers waiting on (or heading to) a CLF ship that is leaving must look elsewhere. */
  private turnAwayQueue(c: ClfRun): void {
    const ci = this.clfs.indexOf(c);
    const waiting = [...c.queue];
    c.queue = [];
    for (const ri of waiting) {
      this.receivers[ri].target = null;
      this.receivers[ri].state = 'ON_STATION';
      this.chooseSource(ri);
    }
    this.receivers.forEach((r, ri) => {
      if (r.state === 'TRANSIT_TO_CLF' && r.target?.kind === 'clf' && r.target.idx === ci) {
        r.target = null;
        this.chooseSource(ri);
      }
    });
  }

  private sendClfToDepot(i: number): void {
    const c = this.clfs[i];
    let best = -1;
    let bestNm = Infinity;
    const candidates = this.depots
      .map((d, idx) => ({ d, idx }))
      .filter(({ d }) => this.canDock(d.spec, 'clf'))
      .sort((a, b) => distanceNm(c.pos, a.d.spec.position) - distanceNm(c.pos, b.d.spec.position))
      .slice(0, ROUTE_CANDIDATES);
    for (const { d, idx } of candidates) {
      const route = this.router.route(c.pos, d.spec.position);
      if (route && route.lengthNm < bestNm) {
        bestNm = route.lengthNm;
        best = idx;
      }
    }
    if (best < 0) {
      this.log('critical', `${c.spec.name} has no depot it can reach to reload`, c.spec.id);
      c.departing = false;
      return;
    }
    c.departing = false;
    c.depot = best;
    c.state = 'TRANSIT_TO_DEPOT';
    c.stats.depotTrips++;
    this.setCourse(c, this.depots[best].spec.position);
    this.log('info', `${c.spec.name} departing station for ${this.depots[best].spec.name} (${Math.round(bestNm)} nm)`, c.spec.id);
  }

  // ---------------------------------------------------------------- depots

  private stepDepot(i: number): void {
    const d = this.depots[i];
    const dt = this.dt;
    while (d.berthed.length < d.spec.berths && d.queue.length > 0) {
      const v = d.queue.shift()!;
      const e = v.kind === 'receiver' ? this.receivers[v.idx] : this.clfs[v.idx];
      e.timer = this.policy.depotPortHrs;
      d.berthed.push(v);
      d.stats.visits++;
    }
    for (const v of [...d.berthed]) {
      const isReceiver = v.kind === 'receiver';
      const e = isReceiver ? this.receivers[v.idx] : this.clfs[v.idx];
      const tanks = isReceiver ? (e as ReceiverRun).fuel : (e as ClfRun).cargo;
      let budget = d.spec.reloadRateBblPerHr * dt;
      let filling = false;
      for (const f of FUEL_TYPES) {
        const want = e.capacity[f] - tanks[f];
        if (want <= FULL_TOLERANCE * e.capacity[f] || d.inventory[f] <= 0) continue;
        const x = Math.min(want, budget, d.inventory[f]);
        tanks[f] += x;
        d.inventory[f] -= x;
        d.stats.issuedBbl[f] += x;
        budget -= x;
        filling = true;
        if (budget <= 0) break;
      }
      e.timer -= dt;
      if (filling || e.timer > 0) continue;
      d.berthed.splice(d.berthed.indexOf(v), 1);
      if (isReceiver) {
        const r = e as ReceiverRun;
        r.stats.depotVisits++;
        this.log('info', `${r.spec.name} refueled at ${d.spec.name}`, r.spec.id);
        this.headBackToStation(r);
      } else {
        const c = e as ClfRun;
        c.state = 'RETURNING';
        this.setCourse(c, c.spec.station);
        this.log('info', `${c.spec.name} reloaded at ${d.spec.name}, returning to station`, c.spec.id);
      }
    }
  }

  /** CLF cargo level as a fraction (lowest cargo type it carries). */
  cargoFraction(c: ClfRun): number {
    let min = 1;
    for (const f of FUEL_TYPES) if (c.capacity[f] > 0) min = Math.min(min, c.cargo[f] / c.capacity[f]);
    return min;
  }
}
