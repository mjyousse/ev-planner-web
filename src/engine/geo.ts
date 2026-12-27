export interface LatLon { lat: number; lon: number }

export interface RoutePoint {
  lat: number;
  lon: number;
  /** Distance from the start, km. */
  km: number;
  elevationM: number;
  /** The ground's height right here, m. `elevationM` is evened out over a few km for the battery math. */
  groundM?: number;
  /** Forecast wind at vehicle height, m/s, and the direction it blows from. */
  windMs?: number;
  windFromDeg: number;
  temperatureC?: number;
  /** Posted (or road-class) limit for the segment ending here, km/h. */
  speedLimitKmh?: number;
}

export interface DrivingRoute {
  points: RoutePoint[];
  /** Router travel time, seconds. */
  travelTime: number;
  hasElevation: boolean;
  hasWeather: boolean;
  /** True when most of the road has a real or router speed instead of one average. */
  hasSpeedLimits: boolean;
}

const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceKm(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function fastDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const x = rad(lon2 - lon1) * Math.cos(rad((lat1 + lat2) / 2));
  const y = rad(lat2 - lat1);
  return Math.sqrt(x * x + y * y) * R;
}

/** Initial bearing from a to b, degrees clockwise from north. */
export function bearingDeg(a: LatLon, b: LatLon): number {
  const la1 = rad(a.lat), la2 = rad(b.lat), dLon = rad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(la2);
  const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export const totalKm = (r: DrivingRoute) => r.points.at(-1)?.km ?? 0;
export const averageSpeedKmh = (r: DrivingRoute) => totalKm(r) / Math.max(r.travelTime / 3600, 0.01);

/** Builds a route from raw coordinates, resampled to roughly `spacingKm`. */
export function routeFromCoordinates(coords: LatLon[], travelTime: number, spacingKm = 1): DrivingRoute {
  const points: RoutePoint[] = [];
  let total = 0, since = 0;
  coords.forEach((c, i) => {
    if (i > 0) {
      const d = distanceKm(coords[i - 1], c);
      total += d;
      since += d;
    }
    if (i === 0 || i === coords.length - 1 || since >= spacingKm) {
      points.push({ lat: c.lat, lon: c.lon, km: total, elevationM: 0, windFromDeg: 0 });
      since = 0;
    }
  });
  return { points, travelTime, hasElevation: false, hasWeather: false, hasSpeedLimits: false };
}

/** Distance from a point to the road between two route points, and how far along that piece it falls (0 to 1). */
export function toSegment(lat: number, lon: number, a: LatLon, b: LatLon): { km: number; t: number } {
  const k = Math.cos(rad(lat));
  const ax = (a.lon - lon) * k, ay = a.lat - lat, bx = (b.lon - lon) * k, by = b.lat - lat;
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0;
  return { km: rad(Math.hypot(ax + dx * t, ay + dy * t)) * R, t };
}

export interface Spot { routeKm: number; offRouteKm: number }

/**
 * Finds where places sit along a route. Distances are to the road between the saved points, not to the nearest
 * point, so a charger beside the road isn't counted as a detour. A coarse grid keeps it quick for 15,000 stations.
 */
export class RouteLocator {
  private cells = new Map<string, number[]>();
  private size: number;
  constructor(private points: RoutePoint[], private maxKm: number) {
    this.size = Math.max(0.1, (maxKm / 111) * 1.6);
    let prev = '';
    points.forEach((p, i) => {
      const k = this.key(p.lat, p.lon);
      const list = this.cells.get(k);
      if (!list) this.cells.set(k, [i]); else if (prev !== k || list[list.length - 1] !== i) list.push(i);
      prev = k;
    });
  }
  private key(lat: number, lon: number) { return `${Math.floor(lat / this.size)}:${Math.floor(lon / this.size)}`; }

  /** Undefined when the place is farther than maxKm from the route. */
  locate(lat: number, lon: number): Spot | undefined { return this.passes(lat, lon).reduce<Spot | undefined>((b, p) => (!b || p.offRouteKm < b.offRouteKm - 1e-9 ? p : b), undefined); }

  /** Every time the route goes by, in order. A trip out and back passes the same charger twice, and both count. */
  passes(lat: number, lon: number): Spot[] {
    const y = Math.floor(lat / this.size), x = Math.floor(lon / this.size);
    const hits: Spot[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const i of this.cells.get(`${y + dy}:${x + dx}`) ?? []) {
        for (const j of [i - 1, i]) {
          const a = this.points[j], b = this.points[j + 1];
          if (!a || !b) continue;
          const s = toSegment(lat, lon, a, b);
          if (s.km <= this.maxKm) hits.push({ routeKm: a.km + (b.km - a.km) * s.t, offRouteKm: s.km });
        }
      }
    }
    hits.sort((a, b) => a.routeKm - b.routeKm);
    const out: Spot[] = [];
    let last = -Infinity;
    for (const h of hits) {
      const e = out[out.length - 1];
      // One pass stays within reach of the place for a few times its width at most.
      if (e && h.routeKm - last <= Math.max(10, this.maxKm * 2)) { if (h.offRouteKm < e.offRouteKm - 1e-9) out[out.length - 1] = h; } else out.push(h);
      last = h.routeKm;
    }
    return out;
  }
}

/** Indices roughly every `spacingKm`, always including the last point. */
export function sampleIndices(route: DrivingRoute, spacingKm: number): number[] {
  const idx: number[] = [];
  let last = -Infinity;
  route.points.forEach((p, i) => {
    if (p.km - last >= spacingKm) { idx.push(i); last = p.km; }
  });
  const end = route.points.length - 1;
  if (end >= 0 && idx.at(-1) !== end) idx.push(end);
  return idx;
}

export function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
