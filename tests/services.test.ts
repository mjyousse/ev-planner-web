import { describe, expect, it } from 'vitest';
import { appleLink, googleLinks, type NavStop } from '../src/links';
import { parsePhoton, tileSpot } from '../src/services/live';
import { decodePolyline6, mergeTolls, parseOsrm, parseTolls, roadName } from '../src/services/osrm';
import { statesAlong } from '../src/services/feed';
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
  it('loads only the states a road passes', () => { expect(statesAlong([{ lat: 30.27, lon: -97.74 }])).toEqual(['TX']); });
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
    expect([d.startSoC, d.pinned, d.avoided, d.mode]).toEqual([77, [{ id: -5, departSoC: 66 }], [9], 'fastest']);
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
