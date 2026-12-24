import { describe, expect, it } from 'vitest';
import { RouteError, type Services } from '../src/services/net';
import { bestRoad, NoWayError, planOf, Session } from '../src/session';
import { DEFAULTS, newTrip, point, type Settings, type Trip } from '../src/store';
import { socAfter, timeline, minutesTo } from '../src/timeline';
import { offline } from './helpers';

const env = offline();
const s: Settings = { ...DEFAULTS, port: { [DEFAULTS.vehicleId]: { port: 'NACS', adapters: ['CCS1'] } } };
const trip = async (names: string[], o: Partial<Trip> = {}): Promise<Trip> => ({ ...newTrip(), points: await Promise.all(names.map(async (n) => point((await env.services.search(n, undefined, new AbortController().signal))[0]))), ...o });

describe('whole trips on the real highway map', () => {
  it('plans Los Angeles to Santa Fe the way a careful driver would', async () => {
    const seen: string[] = [];
    const p = await new Session(env.services, env.feed).plan(await trip(['Los Angeles', 'Santa Fe']), s, { draft: () => seen.push('draft'), status: (t) => seen.push(t) });
    const road = p.roads[p.road], x = road.fastest;
    expect(p.final).toBe(true);
    expect(seen).toContain('draft');
    expect(road.km / 1.609).toBeGreaterThan(780);
    expect(x.stops.length).toBeLessThan(9);
    for (const c of x.stops) { expect(c.arriveSoC).toBeGreaterThanOrEqual(10 - 1e-6); expect(c.charger.dealer).toBe(false); }
    expect(planOf(road, 'cheapest').totalCost).toBeLessThanOrEqual(x.totalCost);
  });

  it('lays it out on the clock with no gaps', async () => {
    const t = await trip(['Kansas City', 'Denver']);
    t.points.splice(1, 0, { ...(await trip(['Topeka'])).points[0]!, dwell: 45 });
    const p = await new Session(env.services, env.feed).plan(t, s), road = p.roads[p.road], plan = road.fastest;
    const b = timeline(road, plan, p.points, p.options);
    b.forEach((x, i) => { if (i) expect(x.from).toBeCloseTo(b[i - 1].to, 6); });
    expect(b.at(-1)!.to).toBeCloseTo(plan.totalMinutes, 0);
    expect(b.filter((x) => x.kind === 'charge')).toHaveLength(plan.stops.length);
    expect(b.find((x) => x.kind === 'stay')!.to - b.find((x) => x.kind === 'stay')!.from).toBe(45);
    const c = plan.stops[0];
    expect(minutesTo(c, c.departSoC, p.options)).toBeCloseTo(c.chargeMinutes, 0);
    expect(socAfter(c, c.chargeMinutes + 0.5, p.options)).toBeGreaterThanOrEqual(Math.floor(c.departSoC));
  });

  it('gets the same trip back by the same road', async () => {
    const p = await new Session(env.services, env.feed).plan(await trip(['Los Angeles', 'Flagstaff', 'Los Angeles']), s);
    const half = p.roads[p.road].pointKm[1];
    const stops = p.roads[p.road].fastest.stops;
    expect(stops.some((x) => x.routeKm < half) && stops.some((x) => x.routeKm > half)).toBe(true);
  });

  it('says an adapter would open the way when that is all that is missing', async () => {
    const list = (await env.feed.load('all')).stations.filter((x) => !/tesla|ionna/i.test(x.network ?? '')).map((x) => ({ ...x, connectors: ['CCS'] }));
    const only = { states: () => ['all'], load: async () => ({ stations: list }) };
    const e = await new Session(env.services, only).plan(await trip(['Los Angeles', 'Phoenix', 'Santa Fe']), { ...s, port: {} }).catch((x) => x);
    expect(e).toBeInstanceOf(NoWayError);
    expect(e.adapter).toBe('CCS1');
  });

  it('asks the road service once for a leg it already has', async () => {
    let calls = 0;
    const counting: Services = { ...env.services, route: (...a) => { calls++; return env.services.route(...a); } };
    const x = new Session(counting, env.feed), t = await trip(['Miami', 'Orlando', 'Atlanta']);
    await x.plan(t, s);
    const before = calls;
    await x.plan({ ...t, startSoC: 80 }, s);
    await x.plan({ ...t, pinned: [] }, s, { quick: true });
    expect(calls).toBe(before);
  });

  it('keeps planning when hills or weather are down, and says so', async () => {
    const down: Services = { ...env.services, elevation: async () => undefined, weather: async () => { throw new Error('down'); } };
    const p = await new Session(down, env.feed).plan(await trip(['Miami', 'Orlando']), s);
    expect(p.notes.join(' ')).toMatch(/Hills.*forecast/s);
  });

  it('refuses a trip with the same place twice in a row', async () => {
    await expect(new Session(env.services, env.feed).plan(await trip(['Miami', 'Miami']), s)).rejects.toThrow(RouteError);
  });

  it('picks the road by what the driver asked for', async () => {
    const p = await new Session(env.services, env.feed).plan(await trip(['Chicago', 'Denver']), s);
    const fast = bestRoad(p.roads, 'fastest', s);
    expect(p.roads[fast].fastest.totalMinutes).toBeLessThan(Math.min(...p.roads.map((r) => r.fastest.totalMinutes)) + 60);
  });
});
