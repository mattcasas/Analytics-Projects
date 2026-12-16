import { describe, expect, it } from 'vitest';
import { distanceNm } from '../src/sim/geo';
import { GridRouter } from '../src/sim/routing';
import { loadMask } from './helpers';

const router = new GridRouter(loadMask());
const at = (lat: number, lon: number) => ({ lat, lon });

describe('ocean routing on the real coastline', () => {
  it.each([
    // [name, from, to, min nm, max nm]  — ranges bracket published sailing distances
    ['Pearl Harbor to Guam (crosses antimeridian)', at(21.35, -157.95), at(13.44, 144.65), 3200, 3500],
    ['Andaman Sea to South China Sea via Malacca', at(6, 96), at(6, 110), 950, 1250],
    ['Bahrain to Djibouti via Hormuz and Bab el-Mandeb', at(26.21, 50.61), at(11.6, 43.14), 1700, 2000],
    ['Djibouti to Rota via Suez', at(11.6, 43.14), at(36.62, -6.33), 3200, 3700],
    ['Singapore to Bahrain', at(1.46, 103.82), at(26.21, 50.61), 3500, 3900],
  ])('%s', (_name, from, to, min, max) => {
    const route = router.route(from, to)!;
    expect(route).not.toBeNull();
    expect(route.lengthNm).toBeGreaterThan(min);
    expect(route.lengthNm).toBeLessThan(max);
  });

  it('every leg of a route stays at sea', () => {
    const route = router.route(at(1.46, 103.82), at(26.21, 50.61))!;
    for (let i = 2; i < route.path.length - 2; i++) {
      expect(router.lineOfSight(route.path[i - 1], route.path[i])).toBe(true);
    }
  });

  it('uses a straight line in open ocean', () => {
    const a = at(10, 140), b = at(20, 150);
    const route = router.route(a, b)!;
    expect(route.path).toHaveLength(2);
    expect(route.lengthNm).toBeCloseTo(distanceNm(a, b));
  });
});
