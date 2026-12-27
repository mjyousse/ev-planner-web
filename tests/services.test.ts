import { afterEach, describe, expect, it, vi } from 'vitest';
import { distanceKm } from '../src/engine/geo';
import { appleLink, googleLinks, type NavStop } from '../src/links';
import { houseNumber, mergePlaces, missed, parseCensus, parsePhoton, parseStreets, spread, tileSpot, heightZoom } from '../src/services/live';
import { decodePolyline6, leftOver, mergeTolls, osrmRoute, parseOsrm, parseTolls, parseValhalla, pickAvoiding, roadName } from '../src/services/osrm';
import { statesAlong } from '../src/services/feed';
import type { Leg } from '../src/services/net';
import { estimateTolls } from '../src/engine/tolls';
import { TownList } from '../src/services/towns';
import { offline } from './helpers';
import { bestIndex, decodeTrip, DEFAULTS, encodeTrip, moved, newTrip, point, shorterOrder } from '../src/store';
import { hour } from '../src/ui/list';
import { nights } from '../src/ui/tripbar';

const flat = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => Math.hypot(a.lat - b.lat, a.lon - b.lon) * 111;
const at = (name: string, lat: number, lon: number) => point({ name, detail: '', lat, lon });

describe('reading the road services', () => {
  it('splits a road into legs and turns the router’s speed back into the limit', () => {
    const [legs] = parseOsrm({ routes: [{ geometry: { coordinates: [[0, 0], [0, 1], [0, 2]] }, legs: [{ distance: 1000, duration: 60, summary: 'Katy Freeway', steps: [{ ref: 'I 10; US 90', distance: 900 }, { ref: 'TX 71', distance: 100 }], annotation: { speed: [25] } }, { distance: 2000, duration: 90, summary: '', annotation: { speed: [20] } }] }] });
    expect(legs.map((l) => l.coords.length)).toEqual([2, 2]);
    expect(legs[0].limits![0]).toBeCloseTo(112.5);
    expect(legs[0].road).toBe('I-10');
  });
  it('writes road names the way people do', () => { expect(['I 35', 'US 290', 'Texas State Highway 71', 'Main Street'].map(roadName)).toEqual(['I-35', 'US 290', 'Hwy 71', 'Main Street']); });
  it('counts only the tolled pieces and names them', () => {
    const shape = '_c`|@_c`|@_ibE_ibE_ibE_ibE_ibE_ibE';
    expect(decodePolyline6(shape)).toHaveLength(4);
    const t = mergeTolls(parseTolls({ shape, edges: [{ toll: true, names: ['TX 130', 'TX 130 Toll'], length: 5, begin_shape_index: 0, end_shape_index: 1 }, { toll: false, length: 9, begin_shape_index: 1, end_shape_index: 2 }, { toll: true, names: ['TX 130 Toll'], length: 2, begin_shape_index: 2, end_shape_index: 3 }] }));
    expect(t.map((x) => [x.name, x.km, x.pieces.length])).toEqual([['TX 130 Toll', 7, 2]]);
  });
  it('puts the town before a shop named after it', () => {
    const f = (name: string, osm_key: string, osm_value: string) => ({ properties: { name, osm_key, osm_value, state: 'Texas', countrycode: 'US' }, geometry: { coordinates: [-98, 29] } });
    expect(parsePhoton({ features: [f('San Antonio Temple', 'amenity', 'place_of_worship'), f('San Antonio', 'place', 'city')] }, 'san antonio texas')[0].name).toBe('San Antonio');
  });
  it('finds the right pixel on a height tile', () => { const t = tileSpot({ lat: 35.687, lon: -105.938 }); expect([t.x, t.y]).toEqual([105, 201]); expect(t.px).toBeLessThan(256); });
  it('takes finer heights for shorter roads', () => { const way = (deg: number) => Array.from({ length: 500 }, (_, i) => ({ lat: 39, lon: -106 + (deg * i) / 500 })); expect([1, 6, 20].map((d) => heightZoom(way(d)))).toEqual([11, 10, 9]); });
  it('loads only the states a road passes', () => { expect(statesAlong([{ lat: 30.27, lon: -97.74 }])).toEqual(['TX']); });
});

describe('finding an address', () => {
  it('tells a house number from a name that starts with one', () => {
    expect(houseNumber('1100 Congress Ave, Austin')).toEqual(['1100', 'Congress Ave, Austin']);
    expect([houseNumber('7 Eleven'), houseNumber('Austin'), houseNumber('78701'), houseNumber('6 flags')]).toEqual([undefined, undefined, undefined, undefined]);
  });
  it('reads the Census Bureau’s answer the way people write addresses', () => {
    const j = { result: { addressMatches: [{ matchedAddress: '301 W 2ND ST, AUSTIN, TX, 78701', coordinates: { x: -97.747, y: 30.264 } }] } };
    expect(parseCensus(j)).toEqual([{ name: '301 W 2nd Street', detail: 'Austin, TX 78701', lat: 30.264, lon: -97.747 }]);
    expect(parseCensus(undefined)).toEqual([]);
  });
  it('lists a street once per town and drops the same address said twice', () => {
    const f = (name: string, city: string) => ({ properties: { name, city, state: 'Texas', postcode: '78701' }, geometry: { coordinates: [-97.7, 30.2] } });
    expect(parseStreets({ features: [f('Main Street', 'Austin'), f('Main Street', 'Austin'), f('Main Street', 'Manor')] }).map((x) => x.city)).toEqual(['Austin', 'Manor']);
    expect(mergePlaces([{ name: 'a', detail: '', lat: 30, lon: -97 }, { name: 'b', detail: '', lat: 30.0005, lon: -97 }, { name: 'c', detail: '', lat: 30.1, lon: -97 }]).map((x) => x.name)).toEqual(['a', 'c']);
  });
  it('looks around the other end of the trip and home, each once', () => {
    const [a, b, c, d] = [[41.9, -87.6], [30.3, -97.7], [30.35, -97.6], [35, -90]].map(([lat, lon]) => ({ lat, lon }));
    expect(spread([a, b, c, a, d])).toEqual([a, b, d]);
  });
  it('counts the typed words an answer is missing', () => {
    const p = { name: '500 S Buena Vista St', detail: 'Burbank, CA 91521', lat: 0, lon: 0 };
    expect([missed('South Buena Vista Street Burbank California', p), missed('s buena vista st burb', p), missed('Buena Vista Drive Georgetown', p)]).toEqual([0, 0, 2]);
  });
  it('knows state letters in the preview, small towns, and the town in a street address', async () => {
    const find = async (q: string) => { const [p] = await offline().services.search(q, undefined, new AbortController().signal); return p && `${p.name}, ${p.detail}`; };
    expect(await find('austin tx')).toBe('Austin, Texas');
    expect(await find('Santa Fe NM')).toBe('Santa Fe, New Mexico');
    expect(await find('van nuys')).toBe('Van Nuys, California');
    expect(await find('1100 Congress Ave, Austin, TX 78701')).toMatch(/^Austin, Texas\./);
  });
});

describe('the town list', () => {
  const towns = new TownList([['Austin', 'TX', 30.27, -97.74, 1100000], ['Austin', 'AR', 34.99, -91.98, 0], ['Manor', 'TX', 30.34, -97.56, 0], ['Manorville', 'NY', 40.87, -72.8, 0], ['Santa Fe', 'NM', 35.69, -105.94, 0], ['St. Louis', 'MO', 38.63, -90.2, 0], ['Burbank', 'CA', 34.18, -118.31, 0]]);
  const names = (q: string, near?: { lat: number; lon: number }) => towns.find(q, near).map((t) => `${t[0]} ${t[1]}`);
  it('matches starts, states, small slips and other spellings', () => {
    expect(names('aus')[0]).toBe('Austin TX');
    expect(names('austin ark')).toEqual(['Austin AR']);
    expect(names('manor')[0]).toBe('Manor TX');
    expect(names('sante fe')).toEqual(['Santa Fe NM']);
    expect(names('saint louis')).toEqual(['St. Louis MO']);
    expect(names('100 main')).toEqual([]);
  });
  it('splits a street address at its town', () => {
    const e = towns.endOf('500 S Buena Vista St Burbank CA');
    expect([e?.street, e?.towns[0][0]]).toEqual(['500 S Buena Vista St', 'Burbank']);
    expect(towns.endOf('1100 Congress Ave, aus')?.towns[0][1]).toBe('TX');
    expect(towns.endOf('1100 Congress')).toBeUndefined();
    expect(towns.around({ lat: 30.3, lon: -97.7 }).map((t) => t[0])).toEqual(['Austin', 'Manor']);
  });
});

describe('avoiding tolls, highways and ferries', () => {
  const leg = (km: number, minutes: number, tolls = 0, highways = 0): Leg[] => [{ coords: [], km, seconds: minutes * 60, road: '', left: { tolls, highways, ferries: 0 } }];
  const tolls = { tolls: true, highways: false, ferries: false };
  it('takes the road with no tolls when it is about as quick', () => { const none = leg(156, 129); expect(pickAvoiding(leg(159, 127, 61), none, tolls)).toEqual([none]); });
  it('offers both when the last few toll miles cost hours to skip', () => { const [few, none] = [leg(1300, 816, 7), leg(1640, 1083)]; expect(pickAvoiding(few, none, tolls)).toEqual([few, none]); });
  it('uses whichever one answered', () => { const x = leg(1, 1); expect(pickAvoiding(undefined, x, tolls)).toEqual([x]); expect(pickAvoiding(undefined, undefined, tolls)).toEqual([]); });
  it('counts only what the driver asked to avoid', () => { expect(leftOver(leg(10, 10, 3, 7), tolls)).toBe(3); expect(leftOver(leg(10, 10, 3, 7), { tolls: true, highways: true, ferries: false })).toBe(10); });
  it('spots toll, highway and ferry miles in the road service’s answer', () => {
    const [[l]] = parseValhalla({ trip: { legs: [{ shape: '_c`|@_c`|@_ibE_ibE_ibE_ibE', summary: { length: 12, time: 600 }, maneuvers: [{ length: 5, time: 200, begin_shape_index: 0, end_shape_index: 1, toll: true, highway: true }, { length: 7, time: 400, type: 28, begin_shape_index: 1, end_shape_index: 2 }] }] } });
    expect(l.left).toEqual({ tolls: 5, highways: 5, ferries: 7 });
  });
});

describe('avoiding tolls on long trips', () => {
  type P = { lat: number; lon: number; heading?: number };
  const encode = (c: [number, number][]) => { let out = '', a = 0, b = 0; const put = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1; while (n >= 32) { out += String.fromCharCode((32 | (n & 31)) + 63); n >>= 5; } out += String.fromCharCode(n + 63); }; for (const [lon, lat] of c) { const y = Math.round(lat * 1e6), x = Math.round(lon * 1e6); put(y - a); put(x - b); a = y; b = x; } return out; };
  const line = (a: P, b: P) => Array.from({ length: 201 }, (_, i) => [a.lon + ((b.lon - a.lon) * i) / 200, a.lat + ((b.lat - a.lat) * i) / 200] as [number, number]);
  const reply = (j: any, status = 200) => ({ ok: status === 200, status, json: async () => j }) as Response;
  /** Straight roads, with the public server's own limits. */
  const world = (valhalla?: (q: any) => Response | undefined) => {
    const asked: any[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('osrm') || url.includes('routed-car')) {
        const p = /driving\/([^?]+)/.exec(url)![1].split(';').map((x) => { const [lon, lat] = x.split(',').map(Number); return { lat, lon }; });
        const c = p.slice(1).flatMap((b, i) => line(p[i], b).slice(i ? 1 : 0));
        return reply({ code: 'Ok', waypoints: p.map((x) => ({ location: [x.lon, x.lat] })), routes: [{ geometry: encode(c), legs: p.slice(1).map((b, i) => ({ distance: distanceKm(p[i], b) * 1000, duration: 3600, summary: 'I 10' })) }] });
      }
      const q = JSON.parse(decodeURIComponent(url.split('json=')[1])), p: P[] = q.locations;
      asked.push(q);
      const own = valhalla?.(q);
      if (own) return own;
      if (p.slice(1).reduce((s, b, i) => s + distanceKm(p[i], b), 0) > 1500) return reply({ error_code: 154, error: 'Path distance exceeds the max distance limit: 1500000 meters' }, 400);
      if (p.length > 20) return reply({ error_code: 150, error: 'Exceeded max locations' }, 400);
      return reply({ trip: { legs: p.slice(1).map((b, i) => { const km = distanceKm(p[i], b); return { shape: encode(line(p[i], b)), summary: { length: km, time: km * 36 }, maneuvers: [{ length: km, time: km * 36, begin_shape_index: 0, end_shape_index: 200, highway: true, street_names: ['I 10'] }] }; }) } });
    });
    return asked;
  };
  const go = async (points: P[], quick = false) => { vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] }); const r = osrmRoute(points, { avoid: { tolls: true, highways: false, ferries: false }, alternatives: true, quick }); const safe = r.catch((e) => e); await vi.advanceTimersByTimeAsync(60_000); return (await safe) as Leg[][]; };
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const austin = { lat: 30.27, lon: -97.74 }, york = { lat: 40.71, lon: -74.01 }, la = { lat: 34.05, lon: -118.24 }, dallas = { lat: 32.78, lon: -96.8 };

  it('works out a road longer than the service allows, in pieces that join up', async () => {
    const asked = world(), [[l], ...more] = await go([la, york]);
    expect(more).toEqual([]);
    expect(l.plain).toBeUndefined();
    expect(l.km / distanceKm(la, york)).toBeCloseTo(1, 1);
    expect(l.seconds).toBeCloseTo(l.km * 36, -2);
    expect(l.limits!.length).toBe(l.coords.length - 1);
    expect(l.coords[0][0]).toBeCloseTo(la.lon, 3); expect(l.coords.at(-1)![0]).toBeCloseTo(york.lon, 3);
    // Always eastward: no piece doubles back over the last one.
    expect(l.coords.every((c, i) => !i || c[0] > l.coords[i - 1][0])).toBe(true);
    expect(asked.at(-1).locations[0].heading).toBeGreaterThan(40);
  });
  it('keeps one leg per place when a long trip has stops', async () => {
    world();
    const [legs] = await go([la, austin, dallas, york, dallas]);
    expect(legs.map((l) => Math.round(l.coords.at(-1)![0]))).toEqual([-98, -97, -74, -97]);
  });
  it('splits a trip with more places than the service takes', async () => {
    world();
    const many = Array.from({ length: 30 }, (_, i) => ({ lat: 30 + i * 0.1, lon: -97 }));
    expect((await go(many))[0]).toHaveLength(29);
  });
  it('gives the usual road and says so when the service is down', async () => { world(() => reply(undefined, 503)); expect((await go([austin, dallas]))[0][0].plain).toBe('silent'); });
  it('gives the usual road when there is no road without tolls', async () => { world(() => reply({ error_code: 442, error: 'No path could be found for input' }, 400)); expect((await go([austin, dallas]))[0][0].plain).toBe('refused'); });
  it('uses the usual road only for the part that has no other', async () => {
    const plaza = { lat: 31.5, lon: -97.2 };
    world((q) => (q.locations.some((p: P) => p.lat === 31.5) && q.locations.some((p: P) => p.lat === 32.78) ? reply({ error_code: 442, error: 'No path could be found for input' }, 400) : undefined));
    expect((await go([austin, plaza, dallas, york]))[0].map((l) => l.plain)).toEqual([undefined, 'refused', undefined]);
  });
  it('tries once more when the service is busy', async () => { let n = 0; world(() => (n++ < 2 ? reply(undefined, 429) : undefined)); expect((await go([austin, dallas]))[0][0].plain).toBeUndefined(); });
  it('follows a drag on the usual road when the trip is too long to ask about each time', async () => { const asked = world(); await go([la, york], true); expect(asked).toEqual([]); });
});

describe('toll estimates', () => {
  const line = (a: [number, number], b: [number, number], n = 60) => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n] as [number, number]);
  const cost = (name: string, a: [number, number], b: [number, number], tag = true) => estimateTolls([{ name, km: 0, pieces: [line(a, b)] }], tag);
  it('charges by the mile at that road’s rate, more without a tag', () => {
    const pa: [[number, number], [number, number]] = [[-79.5, 40.2], [-77.5, 40.2]];
    expect(cost('Pennsylvania Turnpike', ...pa).total).toBeCloseTo(105.6 * 0.18, 0);
    expect(cost('Pennsylvania Turnpike', ...pa, false).total).toBeCloseTo(105.6 * 0.18 * 1.9, 0);
    expect(cost('TX 130 Toll', [-97.6, 30.1], [-97.6, 30.4]).total).toBeCloseTo(20.7 * 0.23, 0);
  });
  it('charges a one way crossing only in the paying direction, and once', () => {
    const [nj, ny]: [number, number][] = [[-74.03, 40.768], [-73.995, 40.757]];
    expect(cost('Lincoln Tunnel', nj, ny).parts).toEqual([{ name: 'Lincoln Tunnel', cost: 15.8 }]);
    expect(cost('Lincoln Tunnel', ny, nj).total).toBe(0);
    expect(estimateTolls([{ name: 'NJ 495', km: 3, pieces: [line(nj, [-74.01, 40.762])] }, { name: 'Lincoln Tunnel', km: 2, pieces: [line([-74.012, 40.7625], ny)] }]).total).toBeCloseTo(15.8);
  });
  it('pays a two way bridge once each way, however many pieces it comes in', () => {
    const [a, b]: [number, number][] = [[-84.728, 45.79], [-84.727, 45.845]], mid: [number, number] = [-84.7275, 45.8175];
    const go = (p: [number, number][][]) => estimateTolls([{ name: 'Mackinac Bridge', km: 5, pieces: p }]).total;
    expect([go([line(a, mid), line(mid, b)]), go([line(a, b), line(b, a)])]).toEqual([4, 8]);
  });
  it('says when it had to use a typical rate', () => { expect(cost('Some Toll Road', [-90, 33], [-90, 33.2]).rough).toBe(true); expect(cost('Kansas Turnpike', [-97.3, 37.7], [-96.5, 38.4]).rough).toBe(false); });
});

describe('the trip', () => {
  const [a, b, c, z] = [at('Austin', 30.27, -97.74), at('Waco', 31.55, -97.15), at('Dallas', 32.78, -96.8), at('Tulsa', 36.15, -95.99)];
  it('drops a new stop where it adds the least', () => { expect(bestIndex(b, [a, c, z], flat)).toBe(1); expect(bestIndex(b, [a, null], flat)).toBe(1); });
  it('moves a row', () => { expect(moved([1, 2, 3, 4], 0, 2)).toEqual([2, 3, 1, 4]); });
  it('finds a shorter order only when there is one', () => {
    expect(shorterOrder([a, c, b, z], flat)?.map((p) => p.name)).toEqual(['Austin', 'Waco', 'Dallas', 'Tulsa']);
    expect(shorterOrder([a, b, c, z], flat)).toBeUndefined();
  });
  it('survives a trip through a link, and shrugs off a broken one', () => {
    const t = { ...newTrip(), points: [a, { ...b, name: 'Café Ñ', dwell: 45, chargeTo: 80 }, z], startSoC: 77, pinned: [{ id: -5, departSoC: 66 }], avoided: [9], mode: 'fastest' as const };
    const d = decodeTrip(encodeTrip(t, DEFAULTS))!.trip;
    expect(d.points.map((p) => [p!.name, p!.dwell, p!.chargeTo])).toEqual([['Austin', 0, undefined], ['Café Ñ', 45, 80], ['Tulsa', 0, undefined]]);
    expect(decodeTrip(encodeTrip(t, { ...DEFAULTS, avoid: { tolls: true, highways: false, ferries: true } }))!.avoid).toEqual({ tolls: true, highways: false, ferries: true });
    expect([d.startSoC, d.pinned, d.avoided, d.mode]).toEqual([77, [{ id: -5, departSoC: 66 }], [9], 'fastest']);
    expect([decodeTrip(encodeTrip(t, { ...DEFAULTS, minKW: 250 }))!.minKW, decodeTrip(encodeTrip(t, DEFAULTS))!.minKW]).toEqual([250, 0]);
    expect(decodeTrip('nonsense')).toBeUndefined();
    expect(decodeTrip('')).toBeUndefined();
  });
  it('hands the phone every stop in order', () => {
    const stops: NavStop[] = Array.from({ length: 13 }, (_, i) => ({ name: `s${i}`, lat: 30 + i, lon: -97, kind: 'charge' }));
    const g = googleLinks(stops, { tolls: true, highways: false, ferries: false });
    expect(g).toHaveLength(2);
    expect(new URL(g[0]).searchParams.get('waypoints')!.split('|')).toHaveLength(9);
    expect(new URL(g[1]).searchParams.get('origin')).toBe(new URL(g[0]).searchParams.get('destination'));
    expect(new URL(g[0]).searchParams.get('avoid')).toBe('tolls');
    expect(new URL(appleLink(stops, { tolls: false, highways: false, ferries: false })).searchParams.getAll('waypoint')).toHaveLength(11);
  });
  it('shades the night and reads clock times', () => {
    const noon = new Date(2026, 11, 26, 12).getTime();
    expect(nights(noon, 1440)).toEqual([[420, 1110]]);
    expect(['00:00', '12:00', '18:30', '24:00'].map(hour)).toEqual(['midnight', 'noon', '6:30 PM', 'midnight']);
  });
});
