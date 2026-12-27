import { describe, expect, it } from 'vitest';
import { pickEfficient, scoreKWh, whyEfficient } from '../src/engine/efficient';
import type { DrivingRoute } from '../src/engine/geo';
import { energyModel } from '../src/engine/trip';
import { duration } from '../src/format';
import { DEFAULTS, newTrip, point, type Settings } from '../src/store';
import { Session, showRoad, suggest } from '../src/session';
import type { Services } from '../src/services/net';
import { offline, options } from './helpers';

const model = energyModel(options());
const road = (kmh: number, h: (x: number) => number = () => 100): DrivingRoute => ({ points: Array.from({ length: 101 }, (_, i) => ({ lat: 30 + i / 111.2, lon: -97, km: i, elevationM: h(i), windFromDeg: 0, speedLimitKmh: kmh })), travelTime: 3600, hasElevation: true, hasWeather: false, hasSpeedLimits: true });

describe('the road that uses the least energy', () => {
  it('likes flat, slow roads and short detours', () => {
    const flat = scoreKWh(model, road(100));
    expect(scoreKWh(model, road(100, (x) => 100 + 100 * Math.sin(x / 3)))).toBeGreaterThan(flat * 1.05);
    expect(scoreKWh(model, road(120))).toBeGreaterThan(flat * 1.1); expect(scoreKWh(model, road(80))).toBeLessThan(flat * 0.9);
    expect(scoreKWh(model, road(100), 5)).toBeCloseTo(flat * 1.05, 6);
  });

  it('picks the least energy inside its time limit', () => {
    const r = (minutes: number, kWh: number, hills = true) => ({ minutes, kWh, hills });
    expect(pickEfficient([r(100, 50), r(115, 44)], 0)).toBe(1);
    expect(pickEfficient([r(100, 50), r(125, 30)], 0)).toBe(0); // too slow
    expect(pickEfficient([r(20, 10), r(29, 8)], 0)).toBe(1); // ten minutes are fine on a short trip
    expect(pickEfficient([r(100, 50), r(110, 49)], 0)).toBe(0); // not worth it
    expect(pickEfficient([r(100, 50), r(115, 44), r(105, 44.3)], 0)).toBe(2); // a tie goes to the quicker one
    expect(pickEfficient([r(100, 50), r(105, 40, false)], 0)).toBe(0); // heights missing
    expect(pickEfficient([r(100, 50)], 0)).toBe(0);
  });

  it('says why', () => {
    expect(whyEfficient({ saves: 9.2, minutes: 14, climbM: -180, kmh: -14, share: 0.01 }, duration)).toBe('Uses 9% less energy than the fastest road and takes 14 min longer. It’s flatter and slower.');
    expect(whyEfficient({ saves: 5, minutes: 1, climbM: 5, kmh: 0, share: -0.06 }, duration)).toBe('Uses 5% less energy than the fastest road in about the same time. It’s shorter.');
    expect(whyEfficient({ saves: 4, minutes: 6, climbM: 0, kmh: 0, share: 0 }, duration)).toBe('Uses 4% less energy than the fastest road and takes 6 min longer.');
  });
});

describe('Efficient on a planned trip', () => {
  const env = offline(), s: Settings = { ...DEFAULTS };
  const places = async (...n: string[]) => ({ ...newTrip('efficient'), points: await Promise.all(n.map(async (x) => point((await env.services.search(x, undefined, new AbortController().signal))[0]))) });
  /** The preview's roads with the ground under them: a ridge under everything faster than a state road. */
  const hilly: Services = { ...env.services, elevation: async (p) => p.map((x, i) => 300 + 40 * Math.sin(i)), route: env.services.route };

  it('looks for a road without highways, and only lists it while it’s the one', async () => {
    const x = new Session(hilly, env.feed), t = await places('Albany', 'Buffalo'), p = await x.plan(t, s);
    const before = p.roads.length;
    expect(p.roads.every((r) => r.score > 0 && r.route.hasElevation)).toBe(true);
    p.calm = await x.withoutHighways(t, s, p);
    const fast = suggest(p, 'fastest', s);
    expect(p.calm!.score).toBeLessThan(fast.score); expect(p.calm!.name).not.toMatch(/^I 90/);
    // Made to be the clear winner, to see what the list does with it.
    p.calm = { ...p.calm!, score: fast.score * 0.7, fastest: { ...p.calm!.fastest, totalMinutes: fast.fastest.totalMinutes * 1.1 } };
    showRoad(p, undefined, 'efficient', s);
    expect(p.roads).toHaveLength(before + 1); expect(p.roads[p.road].calm).toBe(true);
    showRoad(p, p.roads[0], 'efficient', s);
    expect(p.roads).toHaveLength(before + 1); expect(p.road).toBe(0);
    showRoad(p, undefined, 'fastest', s);
    expect(p.roads).toHaveLength(before); expect(p.roads[p.road]).toBe(fast);
  });

  it('asks for nothing when highways are already avoided, or the trip is far too long', async () => {
    let calls = 0;
    const x = new Session({ ...hilly, route: (...a) => { calls++; return hilly.route(...a); } }, env.feed);
    const no = { ...s, avoid: { ...s.avoid, highways: true } }, t = await places('Topeka', 'Wichita'), p = await x.plan(t, no);
    calls = 0;
    expect(await x.withoutHighways(t, no, p)).toBeUndefined(); expect(calls).toBe(0);
    const far = await places('Los Angeles', 'Chicago'), q = await x.plan(far, s);
    calls = 0;
    expect(await x.withoutHighways(far, s, q)).toBeUndefined(); expect(calls).toBe(0);
  }, 20_000);

  it('drops a road that takes too long before looking anything else up', async () => {
    let heights = 0;
    const slow: Services = { ...hilly, elevation: async (p) => { heights++; return p.map(() => 100); }, route: async (pts, o) => { const r = await env.services.route(pts, o); return o.avoid.highways ? r.map((legs) => legs.map((l) => ({ ...l, limits: l.limits!.map(() => 40) }))) : r; } };
    const x = new Session(slow, env.feed), t = await places('Topeka', 'Wichita'), p = await x.plan(t, s);
    heights = 0;
    expect(await x.withoutHighways(t, s, p)).toBeUndefined(); expect(heights).toBe(0);
  });
});
