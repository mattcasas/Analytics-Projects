import { describe, expect, it } from 'vitest';
import { record } from '../src/sim/recorder';
import { GridRouter } from '../src/sim/routing';
import { validateScenario } from '../src/sim/scenario';
import { loadMask, loadScenario } from './helpers';

const mask = loadMask();

describe.each(['indopac', 'mideast', 'multi'])('bundled scenario %s', (id) => {
  const scenario = loadScenario(id);

  it('has no validation problems', () => {
    expect(validateScenario(scenario, mask)).toEqual([]);
  });

  it('runs end to end and produces a summary', () => {
    const rec = record(scenario, new GridRouter(mask));
    expect(rec.frames).toBe(scenario.durationDays * 24 + 1);
    expect(rec.summary.totalClfRefuels).toBeGreaterThan(0);
    expect(rec.summary.headlines.length).toBeGreaterThan(3);
    expect(Array.from(rec.lat).every(Number.isFinite)).toBe(true);
  });
});

describe('scale', () => {
  it('handles a 300-ship theater-scale laydown', () => {
    const base = loadScenario('multi');
    const receivers = Array.from({ length: 10 }, (_, k) =>
      base.receivers.map((r) => ({ ...r, id: `${r.id}-x${k}`, name: `${r.name} x${k}` })),
    ).flat();
    const scenario = { ...base, durationDays: 30, receivers };
    const t0 = performance.now();
    const rec = record(scenario, new GridRouter(mask));
    const seconds = (performance.now() - t0) / 1000;
    expect(rec.ships.length).toBeGreaterThan(290);
    expect(seconds).toBeLessThan(10);
  }, 60_000);
});
