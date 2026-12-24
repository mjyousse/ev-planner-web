import { distanceKm, fastDistanceKm, type LatLon } from '../engine/geo';
import type { FeedStation } from '../engine/pricing';
import type { FeedSource } from './feed';
import { RouteError, type Leg, type Place, type Services, type TollRoad } from './net';

/**
 * A stand-in for the live services, used by the private preview and the tests. Roads are the US highways from Natural
 * Earth (public domain), so routes are real highways but start and end at the nearest one. No hills, weather or streets.
 */
export type Edge = [a: number, b: number, km10: number, kmh: number, name: number, toll: number, line: string];
export interface RoadData { names: string[]; nodes: number; edges: Edge[] }
export type CityRow = [name: string, state: string, lat: number, lon: number, people: number, rank: number];

function decode(s: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let r = 0, shift = 0, b = 0;
    do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << shift; shift += 5; } while (b >= 32);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < s.length) { lat += next(); lon += next(); out.push([lon / 2000, lat / 2000]); }
  return out;
}

class Queue {
  private items: [cost: number, node: number][] = [];
  get size() { return this.items.length; }
  push(cost: number, node: number) {
    const q = this.items;
    let i = q.length;
    q.push([cost, node]);
    while (i > 0) { const up = (i - 1) >> 1; if (q[up][0] <= cost) break; q[i] = q[up]; i = up; }
    q[i] = [cost, node];
  }
  pop(): number {
    const q = this.items, top = q[0], x = q.pop()!;
    if (q.length) {
      let i = 0;
      for (;;) { let c = 2 * i + 1; if (c >= q.length) break; if (c + 1 < q.length && q[c + 1][0] < q[c][0]) c++; if (q[c][0] >= x[0]) break; q[i] = q[c]; i = c; }
      q[i] = x;
    }
    return top[1];
  }
}

export class HighwayRouter {
  private lines: [number, number][][];
  private at: LatLon[] = [];
  private out: number[][];
  constructor(private d: RoadData) {
    this.lines = d.edges.map((e) => decode(e[6]));
    this.out = Array.from({ length: d.nodes }, () => []);
    d.edges.forEach((e, i) => {
      const l = this.lines[i], end = l[l.length - 1];
      this.out[e[0]].push(i); this.out[e[1]].push(i);
      this.at[e[0]] ??= { lon: l[0][0], lat: l[0][1] };
      this.at[e[1]] ??= { lon: end[0], lat: end[1] };
    });
  }

  get shapes(): GeoJSON.Feature[] { return this.d.edges.map((e, i) => ({ type: 'Feature', properties: { k: e[3] }, geometry: { type: 'LineString', coordinates: this.lines[i] } })); }
  get tolls() { return this.d.edges.flatMap((e, i) => (e[5] ? [{ name: this.d.names[e[4]] || 'Toll road', km: e[2] / 10, line: this.lines[i] }] : [])); }

  private nearest(p: LatLon): number {
    let best = -1, d = Infinity;
    this.at.forEach((n, i) => { const x = fastDistanceKm(p.lat, p.lon, n.lat, n.lon); if (x < d) { d = x; best = i; } });
    return best;
  }

  route(from: LatLon, to: LatLon, avoid: { tolls: boolean; highways: boolean }, penal?: Set<number>): { leg: Leg; used: number[] } {
    const a = this.nearest(from), b = this.nearest(to), goal = this.at[b];
    const cost = new Map<number, number>([[a, 0]]), prev = new Map<number, number>(), done = new Set<number>();
    const q = new Queue();
    q.push(0, a);
    while (q.size) {
      const n = q.pop();
      if (done.has(n)) continue;
      done.add(n);
      if (n === b) break;
      for (const e of this.out[n]) {
        const [x, y, km10, kmh, , toll] = this.d.edges[e];
        const m = x === n ? y : x;
        if (done.has(m)) continue;
        let h = km10 / 10 / kmh;
        if (penal?.has(e)) h *= 1.35;
        if (avoid.tolls && toll) h *= 6;
        if (avoid.highways && kmh >= 110) h *= 4;
        const c = cost.get(n)! + h;
        if (c < (cost.get(m) ?? Infinity)) { cost.set(m, c); prev.set(m, e); q.push(c + fastDistanceKm(this.at[m].lat, this.at[m].lon, goal.lat, goal.lon) / 125, m); }
      }
    }
    if (a !== b && !prev.has(b)) throw new RouteError('There’s no road between those places.');
    const used: number[] = [];
    for (let n = b; n !== a;) { const e = prev.get(n)!; used.unshift(e); n = this.d.edges[e][0] === n ? this.d.edges[e][1] : this.d.edges[e][0]; }
    const coords: [number, number][] = [[from.lon, from.lat], [this.at[a].lon, this.at[a].lat]], limits: number[] = [60];
    let km = (distanceKm(from, this.at[a]) + distanceKm(this.at[b], to)) * 1.2, hours = km / 50, n = a;
    const roads = new Map<string, number>();
    for (const e of used) {
      const [x, y, km10, kmh, name] = this.d.edges[e];
      const line = x === n ? this.lines[e] : [...this.lines[e]].reverse();
      for (const c of line.slice(1)) { coords.push(c); limits.push(kmh); }
      km += km10 / 10; hours += km10 / 10 / kmh;
      const r = this.d.names[name];
      if (r) roads.set(r, (roads.get(r) ?? 0) + km10);
      n = x === n ? y : x;
    }
    coords.push([to.lon, to.lat]); limits.push(60);
    return { leg: { coords, km, seconds: hours * 3600, limits, road: [...roads].sort((p, r) => r[1] - p[1])[0]?.[0] ?? '' }, used };
  }
}

export function offlineServices(roads: RoadData, cities: CityRow[]): Services & { lines(): GeoJSON.FeatureCollection } {
  let router: HighwayRouter | undefined;
  const place = ([name, state, lat, lon]: CityRow): Place => ({ name, detail: state, lat, lon });
  return {
    /** The highways for drawing, tagged with their speed. */
    lines: () => ({ type: 'FeatureCollection', features: (router ??= new HighwayRouter(roads)).shapes }),
    async route(points, o) {
      await new Promise((ok) => setTimeout(ok, 0));
      router ??= new HighwayRouter(roads);
      const legs: Leg[] = [];
      let used: number[] = [];
      for (let i = 1; i < points.length; i++) { const x = router.route(points[i - 1], points[i], o.avoid); legs.push(x.leg); used = x.used; }
      const all = [legs];
      if (o.alternatives && points.length === 2) {
        const penal = new Set(used);
        for (let k = 0; k < 2; k++) {
          const x = router.route(points[0], points[1], o.avoid, penal);
          if (x.leg.seconds < legs[0].seconds * 1.25 && all.every((l) => Math.abs(l[0].km - x.leg.km) > 5)) all.push([x.leg]);
          for (const e of x.used) penal.add(e);
        }
      }
      return all;
    },
    /** The highway data marks some toll roads, so the preview can show how they look. */
    async tolls(coords) {
      const on = new Set(coords.map((c) => `${c[0]},${c[1]}`));
      router ??= new HighwayRouter(roads);
      const by = new Map<string, TollRoad>();
      for (const { name, km, line } of router.tolls) {
        if (!line.every((c) => on.has(`${c[0]},${c[1]}`))) continue;
        const run = coords.findIndex((c) => c[0] === line[0][0] && c[1] === line[0][1]) <= coords.findIndex((c) => c[0] === line[line.length - 1][0] && c[1] === line[line.length - 1][1]) ? line : [...line].reverse();
        const e = by.get(name) ?? { name, km: 0, pieces: [] };
        e.km += km; e.pieces.push(run); by.set(name, e);
      }
      return [...by.values()].sort((a, b) => b.km - a.km);
    },
    async search(q) {
      const words = q.toLowerCase().replace(/,/g, ' ').split(/\s+/).filter(Boolean);
      const starts = (c: CityRow) => Number(c[0].toLowerCase().startsWith(words[0]));
      return cities.filter(([n, s]) => { const t = `${n} ${s}`.toLowerCase(); return words.every((w) => t.includes(w)); })
        .sort((a, b) => starts(b) - starts(a) || b[4] - a[4]).slice(0, 7).map(place);
    },
    async nameOf(at) {
      let best = cities[0], d = Infinity;
      for (const c of cities) { const x = fastDistanceKm(at.lat, at.lon, c[2], c[3]); if (x < d) { d = x; best = c; } }
      return d < 12 ? { ...place(best), ...at } : { name: `Near ${best[0]}`, detail: best[1], ...at };
    },
  };
}

export const offlineFeed = (stations: FeedStation[], generatedAt: string): FeedSource => ({ states: () => ['all'], load: async () => ({ stations, generatedAt }) });
