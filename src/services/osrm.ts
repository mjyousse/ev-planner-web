import { fastDistanceKm, type LatLon } from '../engine/geo';
import { RouteError, Turnstile, type Avoid, type Left, type Leg, type TollRoad } from './net';

const SERVERS = ['https://router.project-osrm.org/route/v1/driving/', 'https://routing.openstreetmap.de/routed-car/route/v1/driving/'];
const VALHALLA = 'https://valhalla1.openstreetmap.de/route?json=';
const VALHALLA_TRACE = 'https://valhalla1.openstreetmap.de/trace_attributes';
const gate = new Turnstile(1050);

/** OSRM drives at 80% of the posted limit, so dividing by that gives the limit back. US limits stop at 85 mph. */
const OSRM_SHARE = 0.8;
const toLimit = (ms: number) => Math.min(Math.max((ms * 3.6) / OSRM_SHARE, 25), 137);

const at = (p: LatLon) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`;

export function parseOsrm(j: any): Leg[][] {
  return (j?.routes ?? []).map((r: any) => {
    const coords: [number, number][] = typeof r.geometry === 'string' ? decodePolyline6(r.geometry) : r.geometry.coordinates;
    const legs: any[] = r.legs ?? [];
    const pieces = legs.map((l) => l.annotation?.speed?.length ?? 0);
    const exact = pieces.reduce((a, b) => a + b, 0) === coords.length - 1;
    let i = 0;
    return legs.map((l, k): Leg => {
      let end: number;
      if (exact) end = i + pieces[k];
      else if (k === legs.length - 1) end = coords.length - 1;
      else end = nearestIndex(coords, j.waypoints?.[k + 1]?.location, i);
      const part = coords.slice(i, end + 1);
      i = end;
      const road = roadName(longest(l.steps) ?? String(l.summary ?? '').split(',')[0]);
      return { coords: part.length > 1 ? part : [part[0], part[0]], km: l.distance / 1000, seconds: l.duration, limits: exact ? l.annotation.speed.map(toLimit) : undefined, road };
    });
  });
}

/** "I 10" as people write it. */
export const roadName = (n: string) => n.trim().replace(/^(I|US) (\d+)/, (_, k, d) => (k === 'I' ? `I-${d}` : `US ${d}`)).replace(/^(?:[A-Z][a-z]+ )*State (?:Highway|Route|Road) (\d+)/, 'Hwy $1');

/** The road number that covers the most miles, so it says I-40 and not Needles Freeway. */
function longest(steps: any[] | undefined): string | undefined {
  const by = new Map<string, number>();
  for (const s of steps ?? []) { const n = String(s.ref ?? '').split(/[;,]/)[0].trim(); if (n) by.set(n, (by.get(n) ?? 0) + s.distance); }
  return [...by].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function nearestIndex(coords: [number, number][], to: [number, number] | undefined, from: number): number {
  if (!to) return coords.length - 1;
  let best = from, d = Infinity;
  for (let i = from; i < coords.length; i++) { const x = (coords[i][0] - to[0]) ** 2 + (coords[i][1] - to[1]) ** 2; if (x < d) { d = x; best = i; } }
  return best;
}

export function decodePolyline6(s: string): [number, number][] {
  const out: [number, number][] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => { let r = 0, shift = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << shift; shift += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { lat += next(); lon += next(); out.push([lon / 1e6, lat / 1e6]); }
  return out;
}

export function parseValhalla(j: any): Leg[][] {
  const legs = j?.trip?.legs;
  if (!legs) return [];
  return [legs.map((l: any): Leg => {
    const coords = decodePolyline6(l.shape);
    const limits = new Array(Math.max(coords.length - 1, 0)).fill(80);
    const left: Left = { tolls: 0, highways: 0, ferries: 0 };
    let longest = 0, road = '';
    for (const m of l.maneuvers ?? []) {
      const kmh = m.time > 0 ? (m.length / m.time) * 3600 : 50;
      for (let k = m.begin_shape_index; k < m.end_shape_index; k++) limits[k] = Math.min(Math.max(kmh / 0.95, 25), 137);
      if (m.length > longest) { longest = m.length; road = roadName(m.street_names?.at(-1) ?? road); }
      if (m.toll) left.tolls += m.length;
      if (m.highway) left.highways += m.length;
      if (m.type === FERRY) left.ferries += m.length;
    }
    return { coords, km: l.summary.length, seconds: l.summary.time, limits, road, left };
  })];
}
/** Valhalla's number for boarding a ferry. */
const FERRY = 28;

/** What is left of the things to avoid, in km over the whole road. */
export const leftOver = (legs: Leg[], a: Avoid) => legs.reduce((s, l) => s + (a.tolls ? l.left?.tolls ?? 0 : 0) + (a.highways ? l.left?.highways ?? 0 : 0) + (a.ferries ? l.left?.ferries ?? 0 : 0), 0);

/**
 * Chooses between a road that steers away from tolls, highways or ferries and one that refuses them. The strict one
 * wins unless it takes far longer to skip a few last miles, like the tunnels into Manhattan. Then both are offered,
 * the shorter first.
 */
export function pickAvoiding(soft: Leg[] | undefined, strict: Leg[] | undefined, a: Avoid): Leg[][] {
  if (!soft || !strict) return [soft ?? strict].filter((x): x is Leg[] => !!x);
  const time = (l: Leg[]) => l.reduce((s, x) => s + x.seconds, 0), km = (l: Leg[]) => l.reduce((s, x) => s + x.km, 0);
  const s = leftOver(soft, a), h = leftOver(strict, a);
  // Within a stone's throw of each other, so the quicker one is better.
  if (Math.abs(s - h) < 1) return [time(soft) <= time(strict) ? soft : strict];
  if (s < h) return [soft];
  const few = s < Math.max(8, a.highways ? km(soft) * 0.05 : 0);
  if (!few || time(strict) <= time(soft) * 1.15 + 600) return [strict];
  return time(strict) < time(soft) * 1.6 ? [soft, strict] : [soft];
}

async function get(url: string, signal?: AbortSignal) {
  await gate.pass(signal);
  const timeout = AbortSignal.timeout(25_000);
  const r = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  return { ok: r.ok, json: await r.json().catch(() => undefined) };
}

export async function osrmRoute(points: LatLon[], o: { avoid: Avoid; alternatives: boolean; quick: boolean; signal?: AbortSignal }): Promise<Leg[][]> {
  // OSRM's public server can't avoid roads, so those trips go to Valhalla, which can.
  if (o.avoid.tolls || o.avoid.highways || o.avoid.ferries) {
    // A preference alone still uses tolls when they save enough time: New York to Philadelphia kept 38 miles of them.
    const ask = async (strict: boolean) => {
      const no = (k: string, on: boolean) => (on ? { [`use_${k === 'ferries' ? 'ferry' : k}`]: 0, ...(strict ? { [`exclude_${k}`]: true } : {}) } : {});
      const auto = { ...no('tolls', o.avoid.tolls), ...no('highways', o.avoid.highways), ...no('ferries', o.avoid.ferries) };
      // Refusing highways and also disliking them sends it down lanes, so the strict one only refuses.
      if (strict) delete (auto as any).use_highways;
      const q = { locations: points.map((p) => ({ lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), type: 'break' })), costing: 'auto', units: 'kilometers', costing_options: { auto } };
      return get(VALHALLA + encodeURIComponent(JSON.stringify(q)), o.signal);
    };
    // While something is dragged one answer is enough.
    const [r, s] = await Promise.all([ask(true), o.quick ? undefined : ask(false)].map((p) => Promise.resolve(p).catch((e) => { if (o.signal?.aborted) throw e; return undefined; })));
    const [strict] = r?.ok ? parseValhalla(r.json) : [], [soft] = s?.ok ? parseValhalla(s.json) : [];
    const found = pickAvoiding(soft, strict, o.avoid);
    if (found.length) return o.alternatives && points.length === 2 ? found : found.slice(0, 1);
    throw new RouteError((r ?? s)?.json?.error ? `The road service said: ${(r ?? s)!.json.error}` : 'The road service that avoids tolls and highways didn’t answer. Try again in a minute.');
  }
  const path = points.map(at).join(';');
  const alt = o.alternatives && points.length === 2 ? '&alternatives=2' : '';
  const query = o.quick ? '?overview=full&geometries=polyline6' : `?overview=full&geometries=polyline6&annotations=speed${alt}&steps=${points.length === 2 ? 'true' : 'false'}`;
  let message = '';
  for (const server of SERVERS) {
    try {
      const r = await get(server + path + query, o.signal);
      const routes = parseOsrm(r.json);
      if (r.ok && routes.length) return routes;
      message = r.json?.code === 'NoRoute' || r.json?.code === 'NoSegment' ? 'There’s no road between those places.' : '';
      if (message) break;
    } catch (e) { if (o.signal?.aborted) throw e; }
  }
  throw new RouteError(message || 'The free road service isn’t answering right now. Try again in a minute.');
}

/**
 * Toll roads on a road that is already chosen. First Valhalla drives the same road through points along it, which finds
 * the maneuvers with any toll in them. Then only those parts are matched piece by piece, since one maneuver can be a
 * hundred miles with ten of them tolled. Its server takes ten points and 200 km at a time.
 */
export async function tollRoads(coords: [number, number][], signal?: AbortSignal): Promise<TollRoad[]> {
  const pieces = Math.min(Math.max(1, Math.ceil(coords.length / 9000)), 5);
  const maybe: [number, number][] = [];
  for (let n = 0; n < pieces; n++) {
    const a = Math.round((n * (coords.length - 1)) / pieces), b = Math.round(((n + 1) * (coords.length - 1)) / pieces);
    const locations = Array.from({ length: 10 }, (_, i) => { const [lon, lat] = coords[Math.round(a + (i * (b - a)) / 9)]; return { lat: +lat.toFixed(5), lon: +lon.toFixed(5), type: i && i < 9 ? 'through' : 'break' }; });
    const r = await get(VALHALLA + encodeURIComponent(JSON.stringify({ locations, costing: 'auto', units: 'kilometers', costing_options: { auto: { use_tolls: 1 } } })), signal);
    if (!r.ok || !r.json?.trip) throw new Error('tolls');
    maybe.push(...tollParts(r.json).map(([p, q]) => [near(coords, p), near(coords, q)] as [number, number]).filter(([p, q]) => q > p));
  }
  const out: TollRoad[] = [];
  for (const [a, b] of joined(maybe)) for (const [p, q] of slices(coords, a, b, 180)) {
    await gate.pass(signal);
    const part = coords.slice(p, q + 1);
    const body = JSON.stringify({ shape: part.map(([lon, lat]) => ({ lat, lon })), costing: 'auto', shape_match: 'map_snap', units: 'kilometers', filters: { action: 'include', attributes: ['edge.toll', 'edge.names', 'edge.length', 'edge.begin_shape_index', 'edge.end_shape_index', 'shape'] } });
    const r = await fetch(VALHALLA_TRACE, { method: 'POST', body, signal });
    if (!r.ok) throw new Error('tolls');
    out.push(...parseTolls(await r.json()));
  }
  return mergeTolls(out);
}

const near = (coords: [number, number][], [x, y]: [number, number]) => { let best = 0, d = Infinity; coords.forEach(([a, b], i) => { const e = (a - x) ** 2 + (b - y) ** 2; if (e < d) { d = e; best = i; } }); return best; };
const joined = (list: [number, number][]) => { const out: [number, number][] = []; for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) { const e = out.at(-1); if (e && a <= e[1] + 5) e[1] = Math.max(e[1], b); else out.push([a, b]); } return out; };
/** Cuts coords a..b into runs of at most `max` km. */
function slices(coords: [number, number][], a: number, b: number, max: number): [number, number][] {
  const out: [number, number][] = [];
  let from = a, km = 0;
  for (let i = a + 1; i <= b; i++) {
    km += fastDistanceKm(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
    if (km > max || i - from > 14000 || i === b) { out.push([from, i]); from = i; km = 0; }
  }
  return out;
}

/** Start and end of every maneuver that has a toll somewhere in it. */
export function tollParts(j: any): [[number, number], [number, number]][] {
  return j.trip.legs.flatMap((l: any) => { const shape = decodePolyline6(l.shape); return (l.maneuvers ?? []).filter((m: any) => m.toll).map((m: any) => [shape[m.begin_shape_index], shape[Math.min(m.end_shape_index, shape.length - 1)]]); });
}

export function parseTolls(j: any): TollRoad[] {
  const shape = decodePolyline6(j.shape ?? '');
  const out: TollRoad[] = [];
  let last: { t: TollRoad; end: number } | undefined;
  for (const e of j.edges ?? []) {
    if (!e.toll) continue;
    const names: string[] = e.names ?? [], run = shape.slice(e.begin_shape_index, e.end_shape_index + 1);
    // Unnamed ramps count with the road they belong to.
    if (last && last.end === e.begin_shape_index && (!names.length || tollName(names) === last.t.name)) { last.t.km += e.length; last.t.pieces[0].push(...run.slice(1)); last.end = e.end_shape_index; last.t.also = both(last.t.also, names); continue; }
    last = { t: { name: tollName(names), also: names, km: e.length, pieces: [run] }, end: e.end_shape_index };
    out.push(last.t);
  }
  return out;
}

const both = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];

/** Of a road's names, the one that says toll or turnpike reads best. */
const tollName = (names: string[]) => names.find((n) => /toll|turnpike|tpke/i.test(n)) ?? names[0] ?? 'Toll ramp';

/** One entry per road name, longest first, leaving out scraps shorter than a tenth of a mile. */
export function mergeTolls(list: TollRoad[]): TollRoad[] {
  const by = new Map<string, TollRoad>();
  for (const t of list) { const e = by.get(t.name); if (e) { e.km += t.km; e.pieces = [...e.pieces, ...t.pieces]; e.also = both(e.also, t.also); } else by.set(t.name, { ...t }); }
  return [...by.values()].filter((t) => t.km > 0.16).sort((a, b) => b.km - a.km);
}
