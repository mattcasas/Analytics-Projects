import { describe, expect, it } from 'vitest';
import { burnPerHour, Simulation } from '../src/sim/engine';
import { summarize } from '../src/sim/metrics';
import { OpenOceanRouter } from '../src/sim/routing';
import { findReceiverClass } from '../src/sim/shipClasses';
import { baseScenario } from './helpers';

const router = new OpenOceanRouter();
const ddg = findReceiverClass('DDG')!.propulsion!;
const at = (lat: number, lon: number) => ({ lat, lon });

describe('fuel burn', () => {
  it('is the hotel load when stopped and the reference burn at reference speed', () => {
    expect(burnPerHour(ddg, 0)).toBe(ddg.hotelBblPerHr);
    expect(burnPerHour(ddg, ddg.refSpeedKts)).toBeCloseTo(ddg.refBurnBblPerHr);
  });

  it('scales with the cube of speed above the hotel load', () => {
    const above = (v: number) => burnPerHour(ddg, v) - ddg.hotelBblPerHr;
    expect(above(20) / above(10)).toBeCloseTo(8);
  });
});

describe('a ship holding station with no fuel sources', () => {
  it('burns exactly patrol-speed fuel per hour (hand calculation)', () => {
    const s = baseScenario({
      durationDays: 1,
      receivers: [{ id: 'r', name: 'DDG', classId: 'DDG', patrol: [at(0, 0)], initialFuelFraction: 1 }],
    });
    const sim = new Simulation(s, router);
    sim.run();
    const expected = ddg.capacityBbl - burnPerHour(ddg, 12) * 24;
    expect(sim.receivers[0].fuel.F76).toBeCloseTo(expected, 3);
  });

  it('runs dry and is reported dead in the water', () => {
    const s = baseScenario({
      durationDays: 3,
      receivers: [{ id: 'r', name: 'DDG', classId: 'DDG', patrol: [at(0, 0)], initialFuelFraction: 0.05 }],
    });
    const sim = new Simulation(s, router);
    sim.run();
    expect(sim.receivers[0].state).toBe('DEAD_IN_WATER');
    expect(sim.events.some((e) => e.severity === 'critical' && /dead in the water/.test(e.text))).toBe(true);
    expect(summarize(sim).strandedShips).toBe(1);
  });
});

describe('underway refueling from a CLF ship', () => {
  const scenario = () =>
    baseScenario({
      durationDays: 2,
      depots: [{ id: 'd', name: 'Port', position: at(0, 9), berths: 1, reloadRateBblPerHr: 10000, access: 'all' }],
      clfShips: [{ id: 'c', name: 'Oiler', classId: 'T-AO', zoneId: 'z1', station: at(3, 0) }],
      receivers: [{ id: 'r', name: 'DDG', classId: 'DDG', patrol: [at(0, 0)], initialFuelFraction: 0.6005 }],
    });

  it('leaves station below threshold, refuels to full and returns', () => {
    const sim = new Simulation(scenario(), router);
    sim.run();
    const r = sim.receivers[0];
    expect(r.stats.clfRefuels).toBe(1);
    expect(r.stats.depotVisits).toBe(0);
    expect(r.state).toBe('ON_STATION');
    // Everything delivered came out of the oiler's cargo.
    const c = sim.clfs[0];
    expect(c.stats.deliveredBbl.F76).toBeGreaterThan(0.4 * ddg.capacityBbl * 0.95);
  });

  it('spends about the hand-calculated time away from station', () => {
    const sim = new Simulation(scenario(), router);
    sim.run();
    const r = sim.receivers[0];
    // 180 nm each way at 18 kt = 20 h, plus approach, pumping ~1.8 h and breakaway.
    const transit = 2 * (180 / 18);
    const pump = (0.4 * ddg.capacityBbl + 10 * burnPerHour(ddg, 18)) / 2500;
    const expected = transit + 0.5 + pump + 0.25;
    const away = sim.t - r.stats.hoursByState.ON_STATION;
    expect(away).toBeGreaterThan(expected - 1);
    expect(away).toBeLessThan(expected + 1.5);
  });
});

describe('choosing a fuel source', () => {
  it('diverts to a depot when no CLF ship is reachable with reserve', () => {
    const s = baseScenario({
      durationDays: 3,
      depots: [{ id: 'd', name: 'Near Port', position: at(0, 2), berths: 1, reloadRateBblPerHr: 10000, access: 'all' }],
      // Oiler 2,400 nm away: a DDG at 59% would burn ~5,100 bbl getting there, breaking its 20% reserve.
      clfShips: [{ id: 'c', name: 'Far Oiler', classId: 'T-AO', zoneId: 'z1', station: at(0, 40) }],
      receivers: [{ id: 'r', name: 'DDG', classId: 'DDG', patrol: [at(0, 0)], initialFuelFraction: 0.59 }],
      zones: [
        {
          id: 'z1',
          name: 'Zone',
          kind: 'clf',
          polygon: [at(-5, 35), at(-5, 45), at(5, 45), at(5, 35)],
        },
      ],
    });
    const sim = new Simulation(s, router);
    sim.run();
    expect(sim.receivers[0].stats.depotVisits).toBe(1);
    expect(sim.receivers[0].stats.clfRefuels).toBe(0);
    expect(sim.events.some((e) => /diverting to Near Port/.test(e.text))).toBe(true);
  });

  it('does not use a depot the ship is not allowed to dock at', () => {
    const s = baseScenario({
      durationDays: 2,
      depots: [
        { id: 'a', name: 'CLF Only', position: at(0, 1), berths: 1, reloadRateBblPerHr: 10000, access: 'clf-only' },
        { id: 'b', name: 'Open Port', position: at(0, 4), berths: 1, reloadRateBblPerHr: 10000, access: 'all' },
      ],
      receivers: [{ id: 'r', name: 'DDG', classId: 'DDG', patrol: [at(0, 0)], initialFuelFraction: 0.59 }],
    });
    const sim = new Simulation(s, router);
    sim.run();
    expect(sim.depots[0].stats.visits).toBe(0);
    expect(sim.depots[1].stats.visits).toBe(1);
  });

  it('treats a nuclear carrier as always able to reach a source and only refuels JP-5', () => {
    const s = baseScenario({
      durationDays: 3,
      clfShips: [{ id: 'c', name: 'Oiler', classId: 'T-AO', zoneId: 'z1', station: at(5, 0) }],
      depots: [{ id: 'd', name: 'Port', position: at(0, 9), berths: 1, reloadRateBblPerHr: 10000, access: 'all' }],
      receivers: [{ id: 'r', name: 'CVN', classId: 'CVN', patrol: [at(0, 0)], initialFuelFraction: 0.6005 }],
    });
    const sim = new Simulation(s, router);
    sim.run();
    expect(sim.receivers[0].stats.clfRefuels).toBe(1);
    expect(sim.clfs[0].stats.deliveredBbl.JP5).toBeGreaterThan(0);
    expect(sim.clfs[0].stats.deliveredBbl.F76).toBe(0);
  });
});

describe('aviation fuel limits how far a carrier will go', () => {
  it('a carrier diverts to a nearby port rather than crossing an ocean for JP-5', () => {
    const s = baseScenario({
      durationDays: 3,
      zones: [{ id: 'z1', name: 'Far', kind: 'clf', polygon: [at(-5, 75), at(-5, 85), at(5, 85), at(5, 75)] }],
      // 4,800 nm at 18 kt is ~267 h of flight ops: far more JP-5 than the carrier has above reserve.
      clfShips: [{ id: 'c', name: 'Far Oiler', classId: 'T-AO', zoneId: 'z1', station: at(0, 80) }],
      depots: [{ id: 'd', name: 'Near Port', position: at(0, 3), berths: 1, reloadRateBblPerHr: 10000, access: 'all' }],
      receivers: [{ id: 'r', name: 'CVN', classId: 'CVN', patrol: [at(0, 0)], initialFuelFraction: 0.6005 }],
    });
    const sim = new Simulation(s, router);
    sim.run();
    expect(sim.receivers[0].stats.depotVisits).toBe(1);
    expect(sim.receivers[0].stats.clfRefuels).toBe(0);
  });
});

describe('CLF ship reload cycle', () => {
  it('goes to a depot when cargo runs low, reloads and returns to station', () => {
    const s = baseScenario({
      durationDays: 6,
      depots: [{ id: 'd', name: 'Port', position: at(0, 5), berths: 1, reloadRateBblPerHr: 10000, access: 'all' }],
      clfShips: [{ id: 'c', name: 'Oiler', classId: 'T-AO', zoneId: 'z1', station: at(0, 0), initialCargoFraction: 0.27 }],
      receivers: [{ id: 'r', name: 'DDG', classId: 'DDG', patrol: [at(1, 0)], initialFuelFraction: 0.5 }],
    });
    const sim = new Simulation(s, router);
    sim.run();
    const c = sim.clfs[0];
    expect(c.stats.depotTrips).toBe(1);
    expect(c.state).toBe('ON_STATION');
    expect(sim.cargoFraction(c)).toBeGreaterThan(0.9);
  });
});

describe('determinism', () => {
  it('gives identical results for the same seed', () => {
    const s = baseScenario({
      durationDays: 5,
      clfShips: [{ id: 'c', name: 'Oiler', classId: 'T-AO', zoneId: 'z1', station: at(3, 0) }],
      depots: [{ id: 'd', name: 'Port', position: at(0, 9), berths: 1, reloadRateBblPerHr: 10000, access: 'all' }],
      receivers: [0, 1, 2, 3].map((k) => ({ id: `r${k}`, name: `DDG ${k}`, classId: 'DDG', patrol: [at(k, 0), at(k, 2)] })),
    });
    const run = () => {
      const sim = new Simulation(s, router);
      sim.run();
      return JSON.stringify(summarize(sim));
    };
    expect(run()).toBe(run());
  });
});
