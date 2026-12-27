import { totalKm, type DrivingRoute, type RoutePoint } from './geo';

/** How a stretch of road runs. A climb takes at least a third more energy than flat road, a steep one about twice as much. */
export type Slope = 'steep-climb' | 'climb' | 'flat' | 'drop' | 'steep-drop';
/** A stretch with one slope. `peak` is its steepest grade in percent, below zero downhill. */
export interface SlopePiece { slope: Slope; from: number; to: number; peak: number }
/** Everything a stretch of road goes up and down, in meters. */
export interface HillTotals { up: number; down: number }

/** Grades are taken over this much road at least. Shorter than this, the height data is mostly noise. */
export const WINDOW_KM = 1.5;
const CLIMB = 1, STEEP = 3;
/** A rise or fall smaller than this isn't counted as a hill. */
export const MIN_HILL_M = 10;
/** Steeper than any highway: a bridge or a tunnel the height data doesn't know about. */
const NOT_A_ROAD = 9;

const heightOf = (p: RoutePoint) => p.groundM ?? p.elevationM;
/** Heights with each one averaged with its neighbors, which takes out bridges and small errors. */
export const smooth = (p: RoutePoint[]): number[] => p.map((x, i) => (i === 0 || i === p.length - 1 ? heightOf(x) : (heightOf(p[i - 1]) + 2 * heightOf(x) + heightOf(p[i + 1])) / 4));

/** Height at any km. Fast when asked in order. */
export function heights(r: DrivingRoute): (km: number) => number {
  const p = r.points, h = smooth(p);
  let at = 0;
  return (x) => {
    if (x <= p[0].km) return h[0];
    if (x >= p[p.length - 1].km) return h[h.length - 1];
    while (at > 0 && p[at].km > x) at--;
    while (at < p.length - 2 && p[at + 1].km <= x) at++;
    const span = p[at + 1].km - p[at].km;
    return span <= 0 ? h[at] : h[at] + ((h[at + 1] - h[at]) * (x - p[at].km)) / span;
  };
}

/** The shortest stretch worth telling apart when the whole trip is on the screen. */
export const overviewKm = (km: number) => Math.max(WINDOW_KM, km / 100);

/**
 * The whole route in pieces. `detail` is the shortest stretch worth telling apart. Long stretches never hold a steep
 * grade for their whole length, so the limits come down as the stretches get longer.
 */
export function slopePieces(r: DrivingRoute, detail = WINDOW_KM): SlopePiece[] {
  const total = totalKm(r);
  if (!r.hasElevation || r.points.length < 3 || total < 1) return [];
  const window = Math.min(Math.max(detail, WINDOW_KM), total), ease = (WINDOW_KM / window) ** 0.6;
  const n = Math.max(1, Math.round(total / (window / 3))), step = total / n, low = heights(r), high = heights(r);
  const slope = (g: number): Slope => (g >= STEEP * ease ? 'steep-climb' : g >= CLIMB * ease ? 'climb' : g <= -STEEP * ease ? 'steep-drop' : g <= -CLIMB * ease ? 'drop' : 'flat');
  const out: SlopePiece[] = [];
  for (let i = 0; i < n; i++) {
    const mid = (i + 0.5) * step, a = Math.max(0, mid - window / 2), b = Math.min(total, mid + window / 2);
    const g = (high(b) - low(a)) / ((b - a) * 10), s = slope(g), last = out.at(-1);
    if (last?.slope === s) { last.to = (i + 1) * step; last.peak = steeper(last.peak, g); } else out.push({ slope: s, from: i * step, to: (i + 1) * step, peak: g });
  }
  return tidy(out, window * 0.6);
}
const steeper = (a: number, b: number) => (Math.abs(b) > Math.abs(a) ? b : a);

/** Slivers join the longer stretch beside them, the shortest first. */
function tidy(p: SlopePiece[], shortest: number): SlopePiece[] {
  const km = (x?: SlopePiece) => (x ? x.to - x.from : -1);
  while (p.length > 1) {
    let i = -1;
    p.forEach((x, k) => { if (km(x) < shortest && (i < 0 || km(x) < km(p[i]))) i = k; });
    if (i < 0) break;
    const into = km(p[i - 1]) >= km(p[i + 1]) ? p[i - 1] : p[i + 1];
    into.from = Math.min(into.from, p[i].from); into.to = Math.max(into.to, p[i].to);
    p.splice(i, 1);
    for (let k = Math.max(1, i - 1); k <= Math.min(i + 1, p.length - 1);) {
      if (p[k].slope !== p[k - 1].slope) { k++; continue; }
      p[k - 1].to = p[k].to; p[k - 1].peak = steeper(p[k - 1].peak, p[k].peak);
      p.splice(k, 1);
    }
  }
  return p;
}

/** What the road goes up and down between two points, turning point to turning point. Undefined without heights. */
export function hillTotals(r: DrivingRoute, from = 0, to = totalKm(r)): HillTotals | undefined {
  if (!r.hasElevation || r.points.length < 2) return undefined;
  const at = heights(r), start = at(from);
  let up = 0, down = 0, way = 0, low = start, high = start, turn = start, far = start;
  for (const x of [...r.points.map((p) => p.km).filter((k) => k > from && k < to), to]) {
    const y = at(x);
    if (!way) {
      low = Math.min(low, y); high = Math.max(high, y);
      if (y - low >= MIN_HILL_M) { way = 1; turn = low; far = y; } else if (high - y >= MIN_HILL_M) { way = -1; turn = high; far = y; }
    } else if ((y - far) * way > 0) far = y;
    else if ((far - y) * way >= MIN_HILL_M) {
      if (way > 0) up += far - turn; else down += turn - far;
      turn = far; far = y; way = -way;
    }
  }
  if (way > 0) up += far - turn; else if (way) down += turn - far;
  return { up, down };
}

const isRoad = (p: SlopePiece) => Math.abs(p.peak) >= STEEP && Math.abs(p.peak) <= NOT_A_ROAD;
/** The hills worth a sign on the map: the hardest few, kept apart so the signs don't crowd. */
export function hillSigns(pieces: SlopePiece[], km: number, most = 4): SlopePiece[] {
  const out: SlopePiece[] = [];
  for (const p of pieces.filter(isRoad).sort((a, b) => Math.abs(b.peak) * (b.to - b.from) - Math.abs(a.peak) * (a.to - a.from))) {
    if (out.length === most) break;
    if (out.every((x) => Math.abs(x.from + x.to - p.from - p.to) / 2 > km / 8)) out.push(p);
  }
  return out.sort((a, b) => a.from - b.from);
}
/** The steepest hill, in percent and below zero downhill. */
export const steepest = (pieces: SlopePiece[]): number | undefined => pieces.filter(isRoad).map((p) => p.peak).reduce<number | undefined>((a, b) => (a === undefined ? b : steeper(a, b)), undefined);

/** Every hill of a road, worked out once: for a close look, for the whole trip on one screen, and in all. */
export interface Hills { near: SlopePiece[]; far: SlopePiece[]; total: HillTotals; signs: SlopePiece[]; steepest?: number }
const known = new WeakMap<DrivingRoute, Hills>();
export function hillsOf(r: DrivingRoute): Hills | undefined {
  if (!r.hasElevation) return undefined;
  let h = known.get(r);
  if (!h) { const near = slopePieces(r), km = totalKm(r); known.set(r, h = { near, far: slopePieces(r, overviewKm(km)), total: hillTotals(r)!, signs: hillSigns(near, km), steepest: steepest(near) }); }
  return h;
}

/**
 * The drawn line of a road, bend by bend, with how far along the route each corner is. The route keeps about a point a
 * km, each one a corner of this line, so those tie the two together.
 */
export function roadLine(coords: [number, number][], points: RoutePoint[]): { at(km: number): [number, number]; cut(a: number, b: number): [number, number][] } {
  const raw = [0];
  for (let i = 1; i < coords.length; i++) raw.push(raw[i - 1] + Math.hypot((coords[i][0] - coords[i - 1][0]) * Math.cos((coords[i][1] * Math.PI) / 180), coords[i][1] - coords[i - 1][1]));
  const km = new Array<number>(coords.length).fill(0);
  let last = 0, from = points[0]?.km ?? 0;
  const lay = (i: number, to: number) => { const span = raw[i] - raw[last]; for (let k = last + 1; k <= i; k++) km[k] = span > 0 ? from + ((to - from) * (raw[k] - raw[last])) / span : to; last = i; from = to; };
  for (const p of points.slice(1)) {
    let i = last;
    while (i < coords.length && (coords[i][0] !== p.lon || coords[i][1] !== p.lat || (i === last && p.km > from + 1e-9))) i++;
    if (i < coords.length) lay(i, p.km);
  }
  if (last < coords.length - 1) lay(coords.length - 1, points.at(-1)?.km ?? from);
  const find = (x: number) => { let lo = 0, hi = km.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (km[m] <= x) lo = m; else hi = m; } return lo; };
  const at = (x: number): [number, number] => { const i = find(x), j = Math.min(i + 1, coords.length - 1), span = km[j] - km[i], t = span > 0 ? Math.min(Math.max((x - km[i]) / span, 0), 1) : 0; return [coords[i][0] + (coords[j][0] - coords[i][0]) * t, coords[i][1] + (coords[j][1] - coords[i][1]) * t]; };
  return { at, cut(a, b) { const out = [at(a)]; for (let i = find(a) + 1; i < coords.length && km[i] < b; i++) if (km[i] > a) out.push(coords[i]); out.push(at(b)); return out; } };
}
