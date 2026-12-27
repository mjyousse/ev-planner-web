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

  it('keeps every stop at the speed asked for when a road allows it', async () => {
    const x = new Session(env.services, env.feed), t = await trip(['Los Angeles', 'Santa Fe']);
    const any = await x.plan(t, s), fast = await x.plan(t, { ...s, minKW: 250 });
    const road = fast.roads[fast.road];
    expect(road.usedKW).toBeUndefined();
    for (const p of [road.fastest, planOf(road, 'cheapest')]) expect(p.stops.every((c) => c.charger.kw >= 250 && !c.charger.kwIsGuess)).toBe(true);
    expect(planOf(any.roads[any.road], 'cheapest').stops.some((c) => c.charger.kw < 250)).toBe(true);
  });

  it('looks for another road that keeps to the speed when the usual ones can’t', async () => {
    const x = new Session(env.services, env.feed), seen: string[] = [];
    const p = await x.plan(await trip(['Omaha', 'Denver']), { ...DEFAULTS, minKW: 350 }, { status: (m) => seen.push(m) });
    expect(seen).toContain('Looking for a road with 350 kW chargers');
    expect(p.roads[0].usedKW).toBe(250);
    const road = p.roads.find((r) => r.usedKW == null)!;
    expect(road.fastest.stops.length).toBeGreaterThan(0);
    expect(road.fastest.stops.every((c) => c.charger.kw >= 350)).toBe(true);
  });

  it('settles for the closest speed when no road keeps to it', async () => {
    const p = await new Session(env.services, env.feed).plan(await trip(['Billings', 'Denver']), { ...DEFAULTS, minKW: 350 });
    expect(p.roads.map((r) => r.usedKW)).toEqual(p.roads.map(() => 250));
    expect(p.roads[p.road].fastest.stops.every((c) => c.charger.kw >= 250)).toBe(true);
  });

  it('doesn’t go a thousand miles out of the way for faster chargers', async () => {
    const slow = (await env.feed.load('all')).stations.filter((c) => !(['ID', 'MT', 'WY'].includes(c.state!) && (c.max_kw ?? 250) >= 150) && c.state !== 'NV');
    const x = new Session(env.services, { states: () => ['all'], load: async () => ({ stations: slow }) }), t = await trip(['Denver', 'Seattle']);
    const any = await x.plan(t, s), fast = await x.plan(t, { ...s, minKW: 150 });
    expect(fast.roads[fast.road].km).toBeLessThan(any.roads[any.road].km * 1.25);
    expect(fast.roads[fast.road].usedKW).toBeLessThan(150);
    expect(fast.speedDetourKm).toBeGreaterThan(800);
  });

  it('keeps a Kia off Tesla-only sites on a real trip, and gives a Tesla all of them at its own price', async () => {
    const t = await trip(['San Antonio', 'Dallas']), tesla = 'tesla-modely-premium-awd-2026';
    const near = async (vehicleId: string) => { const p = await new Session(env.services, env.feed).plan(t, { ...s, vehicleId }); return { p, sites: p.roads.find((r) => r.name === 'I 35')!.nearby }; };
    const kia = await near(s.vehicleId), y = await near(tesla);
    const has = (l: typeof kia.sites, name: RegExp) => l.find((c) => name.test(c.name));
    expect([has(kia.sites, /^Round Rock, TX/), has(kia.sites, /FM 969/)]).toEqual([undefined, undefined]);
    expect([has(y.sites, /^Round Rock, TX/)!.price.perKWh, has(y.sites, /FM 969/)!.price.perKWh]).toEqual([0.41, 0.4]);
    // The other Round Rock site takes both: other brands pay more there.
    expect([has(kia.sites, /^University Commons/)!.price.perKWh, has(y.sites, /^University Commons/)!.price.perKWh]).toEqual([0.57, 0.4]);
    expect(kia.sites.filter((c) => c.network === 'Tesla').every((c) => c.openToOthers)).toBe(true);
    expect(y.sites.filter((c) => c.network === 'Tesla').length).toBeGreaterThan(kia.sites.filter((c) => c.network === 'Tesla').length);
    for (const r of kia.p.roads) for (const c of r.fastest.stops) expect(c.charger.openToOthers).not.toBe(false);
  });

  it('puts a road that keeps to the speed first, unless it takes far longer', () => {
    const r = (minutes: number, usedKW?: number) => ({ usedKW, missed: [], km: 500, fastest: { totalMinutes: minutes, totalCost: 20, totalKm: 500, detourKm: 0, stops: [] } }) as any;
    expect(bestRoad([r(300, 150), r(340)], 'fastest', s)).toBe(1);
    expect(bestRoad([r(300, 150), r(340)], 'cheapest', s)).toBe(1);
    expect(bestRoad([r(860, 250), r(1030)], 'fastest', s)).toBe(0);
    expect(bestRoad([r(300, 150), r(500)], 'fastest', s)).toBe(0);
    expect(bestRoad([r(300, 50), r(310, 150)], 'fastest', s)).toBe(1);
    expect(bestRoad([r(300), r(290)], 'fastest', s)).toBe(1);
    expect(bestRoad([r(300), { ...r(290), missed: [{ id: 1, name: 'x' }] }], 'fastest', s)).toBe(0);
  });
});
