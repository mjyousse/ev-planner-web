import { distanceKm, type DrivingRoute, type LatLon, type RoutePoint } from './geo';
import type { Leg, HourlyWeather } from '../services/net';

/** Fallback when a road has no speeds at all: drivers go near the limit, routers assume a bit less. */
const LIMIT_OVER_AVERAGE = 1.12;

export interface LegPoints { points: RoutePoint[]; km: number; hasLimits: boolean }

/** Thins a leg to one point about every km, each carrying the average speed limit of the road leading to it. */
export function legPoints(leg: Leg, spacingKm = 1): LegPoints {
  const points: RoutePoint[] = [];
  const average = leg.seconds > 0 ? Math.min((leg.km / (leg.seconds / 3600)) * LIMIT_OVER_AVERAGE, 125) : 90;
  let total = 0, since = 0, weighted = 0;
  leg.coords.forEach(([lon, lat], i) => {
    if (i) {
      const [pl, pa] = leg.coords[i - 1];
      const d = distanceKm({ lat: pa, lon: pl }, { lat, lon });
      total += d; since += d;
      weighted += d * (leg.limits?.[i - 1] ?? average);
    }
    if (i === 0 || i === leg.coords.length - 1 || since >= spacingKm) {
      points.push({ lat, lon, km: total, elevationM: 0, windFromDeg: 0, speedLimitKmh: since > 0 ? weighted / since : undefined });
      since = 0; weighted = 0;
    }
  });
  // Straight pieces come up a little short of the router's own distance; stretch to match.
  const k = total > 0 && leg.km > 0 ? leg.km / total : 1;
  if (k > 0.95 && k < 1.1) for (const p of points) p.km *= k;
  return { points, km: points.at(-1)?.km ?? 0, hasLimits: !!leg.limits };
}

/** Joins legs into one route and says where each one ends. */
export function joinLegs(legs: LegPoints[]): { route: DrivingRoute; endsKm: number[] } {
  const points: RoutePoint[] = [];
  const endsKm: number[] = [];
  let at = 0;
  for (const l of legs) {
    l.points.forEach((p, i) => { if (i || !points.length) points.push({ ...p, km: at + p.km }); });
    at += l.km;
    endsKm.push(at);
  }
  return { route: { points, travelTime: 0, hasElevation: false, hasWeather: false, hasSpeedLimits: legs.every((l) => l.hasLimits) }, endsKm };
}

/** Indices spread evenly by distance, first and last included. */
export function spread(points: RoutePoint[], count: number): number[] {
  const total = points.at(-1)?.km ?? 0;
  const out: number[] = [];
  let next = 0;
  points.forEach((p, i) => { if (p.km >= next - 1e-9 || i === points.length - 1) { out.push(i); next = p.km + total / Math.max(count, 1); } });
  return out;
}

export function applyElevation(points: RoutePoint[], idx: number[], meters: number[]) {
  for (let k = 0; k < idx.length - 1; k++) {
    const a = idx[k], b = idx[k + 1];
    const span = points[b].km - points[a].km;
    for (let i = a; i <= b; i++) points[i].elevationM = meters[k] + (meters[k + 1] - meters[k]) * (span > 0 ? (points[i].km - points[a].km) / span : 0);
  }
}

/** 10 m wind scaled down to car height above open road. */
const HEIGHT_FACTOR = 0.75;
/** Weather is asked for on a half degree grid, about 30 miles, which keeps long trips inside the free service's limits. */
export const cellKey = (p: LatLon) => `${(Math.round(p.lat * 2) / 2).toFixed(1)},${(Math.round(p.lon * 2) / 2).toFixed(1)}`;
export const cellCenter = (key: string): LatLon => { const [lat, lon] = key.split(',').map(Number); return { lat, lon }; };

export function weatherAt(w: HourlyWeather, unix: number): { windMs: number; from: number; tempC: number } | undefined {
  const x = (unix - w.start) / 3600;
  if (x < -1 || x > w.tempC.length) return undefined;
  const i = Math.min(Math.max(Math.floor(x), 0), w.tempC.length - 1), j = Math.min(i + 1, w.tempC.length - 1);
  const f = Math.min(Math.max(x - i, 0), 1);
  const [t0, t1, s0, s1, d0, d1] = [w.tempC[i], w.tempC[j], w.windMs[i], w.windMs[j], w.windFrom[i], w.windFrom[j]];
  if ([t0, t1, s0, s1, d0, d1].some((v) => v == null)) return undefined;
  const r = Math.PI / 180;
  const ax = s0 * Math.sin(d0 * r), ay = s0 * Math.cos(d0 * r), bx = s1 * Math.sin(d1 * r), by = s1 * Math.cos(d1 * r);
  const vx = ax + (bx - ax) * f, vy = ay + (by - ay) * f;
  return { windMs: Math.hypot(vx, vy) * HEIGHT_FACTOR, from: (Math.atan2(vx, vy) / r + 360) % 360, tempC: t0 + (t1 - t0) * f };
}

/** Puts the forecast for the time the car passes on every point. Points without one keep the last known. */
export function applyWeather(points: RoutePoint[], cells: Map<string, HourlyWeather>, passUnix: (km: number) => number): boolean {
  let hits = 0;
  let last: ReturnType<typeof weatherAt>;
  for (const p of points) {
    const w = cells.get(cellKey(p));
    const v = (w && weatherAt(w, passUnix(p.km))) ?? last;
    if (!v) { p.windMs = undefined; p.temperatureC = undefined; continue; }
    if (w) hits++;
    last = v;
    p.windMs = v.windMs; p.windFromDeg = v.from; p.temperatureC = v.tempC;
  }
  return hits > points.length * 0.5;
}

/** Clock changes along the route, as [km, minutes from the start's clock]. */
export function clockSteps(points: RoutePoint[], cells: Map<string, HourlyWeather>): { shifts: [number, number][]; zones: [number, string][] } {
  const shifts: [number, number][] = [], zones: [number, string][] = [];
  let first: number | undefined;
  for (const p of points) {
    const w = cells.get(cellKey(p));
    if (!w || w.offsetSeconds == null) continue;
    first ??= w.offsetSeconds;
    const m = (w.offsetSeconds - first) / 60;
    if (!shifts.length || shifts.at(-1)![1] !== m) shifts.push([p.km, m]);
    if (w.zone && zones.at(-1)?.[1] !== w.zone) zones.push([p.km, w.zone]);
  }
  return { shifts, zones };
}
