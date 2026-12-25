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
  return legs ? [legs.map((l: any) => valhallaLeg(l))] : [];
}

/** One leg of Valhalla's answer, or only its first part when `until` names the point of the shape to stop at. */
function valhallaLeg(l: any, until = Infinity): Leg {
  const all = decodePolyline6(l.shape), coords = until < all.length - 1 ? all.slice(0, until + 1) : all, last = coords.length - 1;
  const limits = new Array(Math.max(last, 0)).fill(80);
  const left: Left = { tolls: 0, highways: 0, ferries: 0 };
  let longest = 0, road = '', km = 0, seconds = 0;
  for (const m of l.maneuvers ?? []) {
    const kmh = m.time > 0 ? (m.length / m.time) * 3600 : 50, from = m.begin_shape_index, to = Math.min(m.end_shape_index, last);
    if (from > last) break;
    const share = to < m.end_shape_index ? lengthOf(all, from, to) / Math.max(lengthOf(all, from, m.end_shape_index), 1e-6) : 1, long = m.length * share;
    for (let k = from; k < to; k++) limits[k] = Math.min(Math.max(kmh / 0.95, 25), 137);
    km += long; seconds += (m.time ?? 0) * share;
    if (long > longest) { longest = long; road = roadName(m.street_names?.at(-1) ?? road); }
    if (m.toll) left.tolls += long;
    if (m.highway) left.highways += long;
    if (m.type === FERRY) left.ferries += long;
  }
  return { coords, km: coords === all ? l.summary.length : km, seconds: coords === all ? l.summary.time : seconds, limits, road, left };
}
const lengthOf = (c: [number, number][], a: number, b: number) => { let km = 0; for (let i = a + 1; i <= b; i++) km += fastDistanceKm(c[i - 1][1], c[i - 1][0], c[i][1], c[i][0]); return km; };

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
  const picky = o.avoid.tolls || o.avoid.highways || o.avoid.ferries;
  // A long trip takes several questions to avoid roads, too slow to follow a drag, so the held road is the plain one.
  if (picky && !(o.quick && tooFar(points))) {
    try { return await avoiding(points, o); }
    catch (e) {
      if (o.signal?.aborted) throw e;
      // A trip on the usual road, saying so, beats no trip.
      const why = e instanceof Refused ? 'refused' : 'silent';
      return (await plainRoute(points, { ...o, alternatives: false })).map((legs) => legs.map((l) => ({ ...l, plain: why })));
    }
  }
  return plainRoute(points, o);
}

type RouteAsk = { avoid: Avoid; alternatives: boolean; quick: boolean; signal?: AbortSignal };
/** Valhalla answered, and the answer is that it can't. */
class Refused extends Error {}
type Spot = LatLon & { heading?: number };

/** Its public server takes up to 1,500 km in a straight line from place to place, and 20 places. This keeps under both. */
const REACH_KM = 1400, PLACES = 18;
const flat = (a: LatLon, b: LatLon) => fastDistanceKm(a.lat, a.lon, b.lat, b.lon);
const tooFar = (p: LatLon[]) => p.length > PLACES || p.slice(1).reduce((s, x, i) => s + flat(p[i], x), 0) > REACH_KM;

async function avoiding(points: LatLon[], o: RouteAsk): Promise<Leg[][]> {
  if (points.length === 2 && !tooFar(points)) {
    const found = (await askAvoiding(points, o)).map((x) => parseValhalla(x)[0]);
    return o.alternatives ? found : found.slice(0, 1);
  }
  const jobs: Promise<Leg[]>[] = [];
  for (let i = 0; i < points.length - 1;) {
    let j = i + 1;
    while (j + 1 < points.length && !tooFar(points.slice(i, j + 2))) j++;
    const some = points.slice(i, j + 1);
    jobs.push(tooFar(some) ? farAvoiding(some[0], some[1], o).then((l) => [l]) : askAvoiding(some, o).then((x) => oneByOne(some, o, parseValhalla(x[0])[0]), (e) => { if (e instanceof Refused) return oneByOne(some, o); throw e; }));
    i = j;
  }
  return [(await Promise.all(jobs)).flat()];
}

/**
 * One place that can't be reached this way, like a plaza on a turnpike, shouldn't cost the rest of the trip. Asks again
 * for each stretch by itself, or only for the ones in `have` that still hold what's to be avoided.
 */
const oneByOne = async (points: LatLon[], o: RouteAsk, have?: Leg[]) => (await Promise.all(points.slice(1).map(async (b, i): Promise<Leg[]> => {
  if (have && (points.length < 3 || o.quick || leftOver([have[i]], o.avoid) < 3)) return [have[i]];
  try { return parseValhalla((await askAvoiding([points[i], b], o))[0])[0]; }
  catch (e) {
    if (!(e instanceof Refused)) throw e;
    return (await plainRoute([points[i], b], { ...o, alternatives: false }))[0].map((l) => ({ ...l, plain: 'refused' }));
  }
}))).flat();

/** Valhalla's own answers, best first. */
async function askAvoiding(points: Spot[], o: RouteAsk): Promise<any[]> {
  // A preference alone still uses tolls when they save enough time: New York to Philadelphia kept 38 miles of them.
  const ask = async (strict: boolean) => {
    const no = (k: string, on: boolean) => (on ? { [`use_${k === 'ferries' ? 'ferry' : k}`]: 0, ...(strict ? { [`exclude_${k}`]: true } : {}) } : {});
    const auto = { ...no('tolls', o.avoid.tolls), ...no('highways', o.avoid.highways), ...no('ferries', o.avoid.ferries) };
    // Refusing highways and also disliking them sends it down lanes, so the strict one only refuses.
    if (strict) delete (auto as any).use_highways;
    const q = { locations: points.map((p) => ({ lat: +p.lat.toFixed(5), lon: +p.lon.toFixed(5), type: 'break', ...(p.heading === undefined ? {} : { heading: p.heading, heading_tolerance: 40 }) })), costing: 'auto', units: 'kilometers', costing_options: { auto } };
    const url = VALHALLA + encodeURIComponent(JSON.stringify(q));
    for (let go = 0; ; go++) {
      try {
        const r = await get(url, o.signal);
        if (r.ok && r.json?.trip) return r.json;
        if (r.json?.error_code) throw new Refused(String(r.json.error));
        throw new Error('busy');
      } catch (e) {
        // Busy or cut off, which a second try often gets past.
        if (o.signal?.aborted || e instanceof Refused || go || o.quick) throw e;
        await new Promise((ok) => setTimeout(ok, 1500));
      }
    }
  };
  // While something is dragged one answer is enough.
  const got = await Promise.allSettled([ask(true), ...(o.quick ? [] : [ask(false)])]);
  o.signal?.throwIfAborted();
  const [strict, soft] = got.map((g) => (g.status === 'fulfilled' ? { json: g.value, legs: parseValhalla(g.value)[0] } : undefined));
  if (!strict && !soft) throw (got.find((g) => g.status === 'rejected' && !(g.reason instanceof Refused)) as PromiseRejectedResult ?? got[0]).reason;
  return pickAvoiding(soft?.legs, strict?.legs, o.avoid).map((l) => (l === strict?.legs ? strict : soft)!.json);
}

/**
 * Two places farther apart than the server allows. It aims at a point on the usual road as far ahead as it may, keeps
 * the answer except its last few hours, and goes on from there. Cutting early means the point it aimed at never shows,
 * and since the cut is in the middle of a road that already avoids tolls, the pieces join without a turn.
 */
async function farAvoiding(a: LatLon, b: LatLon, o: RouteAsk): Promise<Leg> {
  const usual = (await plainRoute([a, b], { ...o, alternatives: false, quick: true }))[0][0].coords;
  const parts: Leg[] = [];
  let from: Spot = a;
  for (let n = 0; n < 8; n++) {
    if (flat(from, b) <= REACH_KM) return joinParts([...parts, parseValhalla((await askAvoiding([from, b], o))[0])[0][0]]);
    let k = usual.length - 1;
    while (k > 0 && fastDistanceKm(from.lat, from.lon, usual[k][1], usual[k][0]) > REACH_KM) k--;
    const l = (await askAvoiding([from, { lat: usual[k][1], lon: usual[k][0] }], o))[0].trip.legs[0], end = cutAt(l), part = valhallaLeg(l, end);
    const [x, y] = [part.coords.at(-2)!, part.coords.at(-1)!];
    parts.push(part);
    from = { lat: y[1], lon: y[0], heading: heading(x, y) };
  }
  throw new Error('far');
}

/** Where to stop following a road that was only aimed at a point: the middle of its longest free stretch, 120 to 500 km short of the end. */
export function cutAt(l: any): number {
  const c = decodePolyline6(l.shape), at = [0];
  for (let i = 1; i < c.length; i++) at.push(at[i - 1] + fastDistanceKm(c[i - 1][1], c[i - 1][0], c[i][1], c[i][0]));
  const total = at.at(-1)!, lo = Math.max(total - 500, total / 2), hi = total - 120, first = (km: number) => { const i = at.findIndex((x) => x >= km); return Math.min(Math.max(i, 1), c.length - 2); };
  let best = 0, spot = (lo + hi) / 2;
  for (const m of l.maneuvers ?? []) {
    if (m.toll || m.type === FERRY) continue;
    const p = Math.max(at[m.begin_shape_index], lo), q = Math.min(at[Math.min(m.end_shape_index, c.length - 1)], hi);
    if (q - p > best) { best = q - p; spot = (p + q) / 2; }
  }
  return first(spot);
}

const heading = ([x1, y1]: [number, number], [x2, y2]: [number, number]) => (Math.round((Math.atan2((x2 - x1) * Math.cos((y1 * Math.PI) / 180), y2 - y1) * 180) / Math.PI) + 360) % 360;

export function joinParts(parts: Leg[]): Leg {
  const sum = (f: (l: Leg) => number) => parts.reduce((s, l) => s + f(l), 0);
  return {
    coords: parts.flatMap((l, i) => (i ? l.coords.slice(1) : l.coords)), limits: parts.flatMap((l) => l.limits!), km: sum((l) => l.km), seconds: sum((l) => l.seconds),
    road: parts.reduce((x, l) => (l.km > x.km ? l : x)).road, left: { tolls: sum((l) => l.left!.tolls), highways: sum((l) => l.left!.highways), ferries: sum((l) => l.left!.ferries) },
  };
}

async function plainRoute(points: LatLon[], o: RouteAsk): Promise<Leg[][]> {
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
  const pieces = Math.min(Math.max(1, Math.ceil(coords.length / 9000), Math.ceil(lengthOf(coords, 0, coords.length - 1) / 1200)), 8);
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
