import type { LatLon } from './engine/geo';
import type { Plug } from './engine/plugs';
import type { PinnedCharger } from './engine/planner';
import { carById } from './engine/cars';
import { EV9_GTLINE, type VehicleProfile } from './engine/vehicles';
import { snapSpeed } from './engine/speed';
import type { Avoid, Place } from './services/net';

/** A place in the trip. The first is the start and the last is the destination. `via` ones only bend the road. */
export interface TripPoint extends Place { key: string; dwell: number; chargeTo?: number; via?: boolean }

/** What the trip is planned for: the least money, the least time or the least energy. */
export type Mode = 'cheapest' | 'fastest' | 'efficient';
export const MODES: Mode[] = ['cheapest', 'fastest', 'efficient'];

export interface Trip {
  points: (TripPoint | null)[];
  startSoC: number;
  arriveSoC: number;
  /** Epoch ms, or null to leave now. */
  leaveAt: number | null;
  mode: Mode;
  pinned: PinnedCharger[];
  avoided: number[];
  /** Which of the road choices is used, or -1 to let the planner pick. */
  road: number;
}

export interface Settings {
  vehicleId: string;
  port: Record<string, { port: Plug; adapters: Plug[] }>;
  minSoC: number;
  maxSoC: number;
  stopsBias: number;
  cheapestMaxExtra: number;
  operatingCostPerMile: number;
  skipDealers: boolean;
  preferBigger: boolean;
  networks: string[];
  maxPrice: number;
  minKW: number;
  teslaMember: boolean;
  weather: boolean;
  speedPct: number;
  maxMph: number;
  usePct: number;
  /** What the driver says a car really uses, Wh per km from the battery, by car. It takes the place of the EPA figure. */
  own: Record<string, number>;
  /** Cars planned with the EPA figure although the driver typed their own, which stays saved. */
  byEpa: Record<string, boolean>;
  avoid: Avoid;
  miles: boolean;
  /** Pays tolls with a tag like E-ZPass or TxTag, which costs less than the bill by mail. */
  tollTag: boolean;
  /** What each new trip is planned for. */
  startWith: Mode;
}

export const DEFAULTS: Settings = {
  vehicleId: EV9_GTLINE.id, port: {}, minSoC: 10, maxSoC: 90, stopsBias: 0.75, cheapestMaxExtra: 60, operatingCostPerMile: 0.2, skipDealers: true, preferBigger: true,
  networks: [], maxPrice: 0, minKW: 0, teslaMember: false, weather: true, speedPct: 100, maxMph: 80, usePct: 100, own: {}, byEpa: {}, avoid: { tolls: false, highways: false, ferries: false }, miles: true, tollTag: true, startWith: 'cheapest',
};

const read = <T>(k: string): T | undefined => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? undefined; } catch { return undefined; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } };

export const loadSettings = (): Settings => {
  const s = { ...DEFAULTS, ...read<Partial<Settings>>('evp.v5.settings') };
  if (!carById(s.vehicleId)) s.vehicleId = DEFAULTS.vehicleId;
  s.minKW = snapSpeed(s.minKW);
  if (!MODES.includes(s.startWith)) s.startWith = DEFAULTS.startWith;
  return s;
};
export const saveSettings = (s: Settings) => write('evp.v5.settings', s);
export const loadRecents = () => read<Place[]>('evp.v5.recents') ?? [];
export function addRecent(p: Place) {
  const same = (a: LatLon, b: LatLon) => Math.abs(a.lat - b.lat) < 0.001 && Math.abs(a.lon - b.lon) < 0.001;
  write('evp.v5.recents', [{ name: p.name, detail: p.detail, lat: p.lat, lon: p.lon }, ...loadRecents().filter((x) => !same(x, p))].slice(0, 8));
}
/** Puts a saved address's name right without moving it in the list. */
export const renameRecent = (from: string, to: string) => write('evp.v5.recents', loadRecents().map((p) => (p.name === from ? { ...p, name: to } : p)));
export const loadTrip = () => { const t = read<Trip>('evp.v5.trip'); return t && Array.isArray(t.points) && t.points.length > 1 ? { ...newTrip(), ...t, mode: MODES.includes(t.mode) ? t.mode : 'cheapest' } : undefined; };
export const saveTrip = (t: Trip) => write('evp.v5.trip', t);

/** Whether the side view of the roads is open. */
export const loadSide = () => read<boolean>('evp.v5.side') ?? true;
export const saveSide = (open: boolean) => write('evp.v5.side', open);

/** Whether the map shows pictures from above. */
export const loadSatellite = () => read<boolean>('evp.v5.satellite') === true;
export const saveSatellite = (on: boolean) => write('evp.v5.satellite', on);

export const newTrip = (mode: Mode = 'cheapest'): Trip => ({ points: [null, null], startSoC: 90, arriveSoC: 15, leaveAt: null, mode, pinned: [], avoided: [], road: -1 });

let n = 0;
export const point = (p: Place, extra: Partial<TripPoint> = {}): TripPoint => ({ name: p.name, detail: p.detail, lat: p.lat, lon: p.lon, dwell: 0, ...extra, key: `p${Date.now().toString(36)}${n++}` });

/** The driver's own figure for a car, Wh per km, when plans use it. */
export const ownUse = (s: Settings, id = s.vehicleId): number | undefined => (s.byEpa[id] ? undefined : s.own[id]);

export const vehicleOf = (s: Settings): VehicleProfile => {
  const v = carById(s.vehicleId) ?? carById(DEFAULTS.vehicleId)!;
  const p = s.port[v.id], own = ownUse(s, v.id);
  return { ...v, ...(p && { port: p.port, adapters: p.adapters.filter((a) => a !== p.port) }), ...(own && { referenceWhPerKm: own }) };
};

/** Where a new stop fits with the least extra distance, never before the start or after the destination. */
export function bestIndex(p: LatLon, points: (LatLon | null)[], dist: (a: LatLon, b: LatLon) => number): number {
  let best = Math.max(1, points.length - 1), extra = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    if (!a || !b) continue;
    const x = dist(a, p) + dist(p, b) - dist(a, b);
    if (x < extra - 1e-9) { extra = x; best = i + 1; }
  }
  return best;
}

/** Moves one item of a list to a new position. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

/**
 * The order of the stops that drives the fewest miles, with the start and destination left where they are. Undefined
 * when the order they're in is already about the best.
 */
export function shorterOrder(points: TripPoint[], dist: (a: LatLon, b: LatLon) => number): TripPoint[] | undefined {
  const mid = points.slice(1, -1).filter((p) => !p.via), a = points[0], z = points[points.length - 1];
  if (mid.length < 2 || mid.length > 8) return undefined;
  const length = (l: LatLon[]) => l.reduce((x, p, i) => (i ? x + dist(l[i - 1], p) : 0), 0);
  let best = mid, least = Infinity;
  const go = (done: TripPoint[], left: TripPoint[], km: number) => {
    if (km >= least) return;
    if (!left.length) { const t = km + dist(done.at(-1)!, z); if (t < least) { least = t; best = done.slice(1); } return; }
    for (const p of left) go([...done, p], left.filter((x) => x !== p), km + dist(done.at(-1)!, p));
  };
  go([a], mid, 0);
  return length([a, ...mid, z]) - least > Math.max(8, least * 0.03) ? [a, ...best, z] : undefined;
}

/** The trip as a short text for a link. Names are kept so it reads the same on another device. */
export function encodeTrip(t: Trip, s: Settings): string {
  const pts = t.points.filter((p): p is TripPoint => !!p).map((p) => [p.name, p.detail, +p.lat.toFixed(5), +p.lon.toFixed(5), p.dwell, p.chargeTo ?? 0, p.via ? 1 : 0]);
  const v = { p: pts, s: t.startSoC, a: t.arriveSoC, l: t.leaveAt ?? 0, m: MODES.indexOf(t.mode), c: t.pinned.map((x) => [x.id, x.departSoC ?? 0]), x: t.avoided, v: s.vehicleId, n: [+s.avoid.tolls, +s.avoid.highways, +s.avoid.ferries], k: s.minKW };
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(v)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeTrip(text: string): { trip: Trip; vehicleId?: string; avoid?: Avoid; minKW?: number } | undefined {
  try {
    const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const v = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))));
    const num = (x: unknown, lo: number, hi: number, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(Math.max(x, lo), hi) : d);
    const points = (v.p as unknown[][]).slice(0, 25).map((a) => point(
      { name: String(a[0]).slice(0, 120), detail: String(a[1]).slice(0, 160), lat: num(a[2], -90, 90, NaN), lon: num(a[3], -180, 180, NaN) },
      { dwell: num(a[4], 0, 4320, 0), chargeTo: a[5] ? num(a[5], 10, 100, 80) : undefined, via: a[6] === 1 || undefined })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
    if (points.length < 2) return undefined;
    const ids = (x: unknown) => (Array.isArray(x) ? x : []);
    return {
      vehicleId: typeof v.v === 'string' && carById(v.v) ? v.v : undefined,
      avoid: Array.isArray(v.n) ? { tolls: !!v.n[0], highways: !!v.n[1], ferries: !!v.n[2] } : undefined,
      minKW: typeof v.k === 'number' ? snapSpeed(v.k) : undefined,
      trip: { ...newTrip(), points, startSoC: num(v.s, 5, 100, 90), arriveSoC: num(v.a, 0, 90, 15), leaveAt: v.l > Date.now() ? v.l : null, mode: MODES[v.m] ?? 'cheapest',
        pinned: ids(v.c).filter((c) => Array.isArray(c) && Number.isInteger(c[0])).map((c) => ({ id: c[0], departSoC: c[1] ? num(c[1], 10, 100, 80) : undefined })), avoided: ids(v.x).filter(Number.isInteger) },
    };
  } catch { return undefined; }
}
