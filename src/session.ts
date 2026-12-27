import { Compute, type Ask, type PlanAnswer } from './compute';
import { distanceKm, RouteLocator, type DrivingRoute, type LatLon, type RoutePoint } from './engine/geo';
import type { PlanWaypoint, TripPlan } from './engine/planner';
import type { Charger, Station } from './engine/pricing';
import { applyElevation, applyWeather, cellCenter, cellKey, clockSteps, joinLegs, legPoints, spread, type LegPoints } from './engine/road';
import { hopKey, KM_PER_MILE, type Caution, type CheaperPick, type Missed, type TripOptions } from './engine/trip';
import { estimateTolls, type TollEstimate } from './engine/tolls';
import { SPEEDS } from './engine/speed';
import { pickEfficient, longest, scoreKWh } from './engine/efficient';
import { energyModel } from './engine/trip';
import { RouteEnergy } from './engine/energy';
import type { FeedSource } from './services/feed';
import { RouteError, type HourlyWeather, type Left, type Leg, type Services, type TollRoad } from './services/net';
import { vehicleOf, type Settings, type Trip, type TripPoint } from './store';

export interface Road {
  name: string;
  coords: [number, number][];
  route: DrivingRoute;
  /** Where each of the driver's places sits along the road, start first. */
  pointKm: number[];
  km: number;
  fastest: TripPlan;
  cheapest?: TripPlan;
  pick?: CheaperPick;
  cautions: Caution[];
  nearby: Charger[];
  /** Set when this road needs slower chargers than asked for: the speed it settled for. */
  usedKW?: number;
  /** Chargers the driver picked that this road can't stop at. */
  missed: Missed[];
  zones: [number, string][];
  shifts: [number, number][];
  /** Undefined until looked up, and when the lookup failed. */
  tolls?: TollRoad[];
  /** The same stretches as km along the road, joined up. */
  tollKm?: [number, number][];
  /** What those tolls come to, worked out from published rates. */
  tollCost?: TollEstimate;
  /** Set when the driver asked to avoid something: km of it that are still here. */
  left?: Left;
  /** Set when this is the usual road because the avoiding one couldn't be had. */
  plain?: Leg['plain'];
  /** Energy this road takes, kWh, the way Efficient compares roads. */
  score: number;
  /** The road without highways, which only Efficient offers. */
  calm?: boolean;
}

export interface Planned {
  points: TripPoint[];
  roads: Road[];
  road: number;
  leaveAt: number;
  /** False until hills and weather are in. */
  final: boolean;
  notes: string[];
  options: TripOptions;
  /** Set when keeping to the charger speed asked for would only work by going this much farther. */
  speedDetourKm?: number;
  feedDate?: string;
  /** A road without highways, looked up after the rest. It joins `roads` only while Efficient picks it. */
  calm?: Road;
}

/** Extra time a road may take to keep to the charger speed asked for: a quarter, and never over two hours. */
const worthIt = (minutes: number, quickest: number) => minutes <= quickest + Math.min(quickest * 0.25, 120);

/** The stops shown for a road: the cheap ones when they are worth it, else the fast ones. */
export const tollOf = (r: Road) => r.tollCost?.total ?? 0;
export const planOf = (r: Road, mode: Trip['mode']): TripPlan => (mode === 'cheapest' && r.cheapest) || r.fastest;

/**
 * Picks among the roads. Fastest goes by time, with extra stops counted against it. Cheapest goes by money, where each
 * mile costs its share of wear too, among roads that stay inside the extra time you allow.
 */
type Taste = Pick<Settings, 'stopsBias' | 'cheapestMaxExtra' | 'operatingCostPerMile'>;
export function bestRoad(roads: Road[], mode: Trip['mode'], s: Taste): number {
  if (mode === 'efficient') return efficientRoad(roads, s);
  // What could go wrong at a stop, as minutes: a dealer's gate, a single stall, a slow plug.
  const risk = (p: TripPlan) => p.stops.reduce((a, x) => a + (x.pinned ? 0 : (x.charger.dealer ? 40 : 0) + (x.charger.stalls < 2 ? 12 : 0) + (x.charger.kw < 60 ? 10 : 0)), 0);
  const time = (r: Road) => { const p = planOf(r, mode); return p.totalMinutes + p.stops.length * (1 - s.stopsBias) * 20 + risk(p); };
  const quickest = Math.min(...roads.map((r) => r.fastest.totalMinutes));
  const money = (r: Road) => { const p = planOf(r, mode); return p.totalCost + tollOf(r) + ((p.totalKm + p.detourKm) / KM_PER_MILE) * s.operatingCostPerMile + risk(p) * 0.25 + (s.cheapestMaxExtra && p.totalMinutes - quickest > s.cheapestMaxExtra + 1 ? 1e6 : 0); };
  const score = mode === 'fastest' ? time : money;
  // Roads that stop where the driver picked go first. Then ones that keep to the charger speed asked for, unless they take far longer.
  const speed = (r: Road) => r.usedKW ?? Infinity, picks = Math.min(...roads.map((r) => r.missed.length)), own = roads.filter((r) => r.missed.length === picks), near = own.filter((r) => worthIt(r.fastest.totalMinutes, Math.min(...own.map((x) => x.fastest.totalMinutes)))), most = Math.max(...near.map(speed));
  const fit = roads.map((r) => near.includes(r) && speed(r) === most);
  return roads.reduce((b, r, i) => (fit[i] && (b < 0 || score(r) < score(roads[b]) - 1e-6) ? i : b), -1);
}

/** The road that uses the least energy, among the ones that keep to the driver's own chargers and speed as well as the fastest does. */
function efficientRoad(roads: Road[], s: Taste): number {
  const usual = roads.filter((r) => !r.calm), base = usual.length ? usual[bestRoad(usual, 'fastest', s)] : roads[0];
  const fair = roads.filter((r) => r.missed.length <= base.missed.length && (r.usedKW ?? Infinity) >= (base.usedKW ?? Infinity));
  const i = pickEfficient(fair.map((r) => ({ minutes: r.fastest.totalMinutes, kWh: r.score, hills: r.route.hasElevation })), fair.indexOf(base));
  return roads.indexOf(fair[i]);
}

/** The road each choice suggests for a planned trip, by itself. */
export function suggest(p: Planned, mode: Trip['mode'], s: Taste): Road {
  const usual = p.roads.filter((r) => !r.calm), all = mode === 'efficient' && p.calm ? [...usual, p.calm] : usual;
  return all[bestRoad(all, mode, s)];
}
/** Puts a road on screen, or the suggested one. The road without highways is on the list only while Efficient suggests it. */
export function showRoad(p: Planned, r: Road | undefined, mode: Trip['mode'], s: Taste) {
  const best = suggest(p, mode, s);
  r ??= best;
  p.roads = [...p.roads.filter((x) => !x.calm), ...(best.calm ? [best] : [])];
  p.road = Math.max(0, p.roads.indexOf(r));
}

export class NoWayError extends Error {
  /** Set when the same trip works with an adapter the driver hasn't said they carry. */
  adapter?: 'CCS1' | 'NACS';
  constructor(message: string, public road?: { coords: [number, number][]; reachKm: number }) { super(message); }
}

interface CachedLeg { leg: Leg; pts: LegPoints; climbed: boolean }
/** A road picked for its chargers. `strict` when it was looked up to keep to the charger speed asked for. */
interface Better { extra: Map<number, LatLon[]>; roads: CachedLeg[][]; strict?: boolean }

const legKey = (a: LatLon, b: LatLon, avoid: string) => `${a.lat.toFixed(4)},${a.lon.toFixed(4)}>${b.lat.toFixed(4)},${b.lon.toFixed(4)}|${avoid}`;
const DAY = 86_400_000;

/** Is it worth looking for a road through better chargers? Yes on long trips, and when a stop is slow or doubtful. */
export const weak = (p: TripPlan) => p.stops.length > 2 || p.stops.some((x) => !x.pinned && (x.charger.kw < 100 || x.charger.dealer || x.chargeMinutes > 50 || x.charger.stalls < 2));

/** Runs a trip through roads, stations, hills, weather and the planner. Keeps what it learned, so small changes are quick. */
export class Session {
  private legs = new Map<string, CachedLeg>();
  private choices = new Map<string, CachedLeg[]>();
  private cells = new Map<string, HourlyWeather>();
  private cellDays = 0;
  private cellsAt = 0;
  private loaded = new Set<string>();
  private loading = new Map<string, Promise<void>>();
  private worker?: Worker;
  private direct?: Compute;
  private waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  private nextId = 1;
  /** Newest build time among the loaded station lists. */
  feedDate?: string;
  onStations?: () => void;

  constructor(private services: Services, private feed: FeedSource, makeWorker?: () => Worker) {
    try {
      this.worker = makeWorker?.();
      if (this.worker) {
        this.worker.onmessage = (e) => { const w = this.waiting.get(e.data.id); this.waiting.delete(e.data.id); if (e.data.error) w?.no(new Error(e.data.error)); else w?.ok(e.data.value); };
        // A browser that blocks workers still plans, just on the page itself.
        this.worker.onerror = () => { this.worker = undefined; this.restart(); };
      }
    } catch { this.worker = undefined; }
    if (!this.worker) this.direct = new Compute();
  }

  private kept: Ask[] = [];
  private restart() {
    this.direct = new Compute();
    for (const a of this.kept) this.direct.answer(a);
    for (const [, w] of this.waiting) w.no(new Error('worker'));
    this.waiting.clear();
  }

  private async ask<T>(a: Ask): Promise<T> {
    if (a.type === 'stations' && this.worker) this.kept.push(a);
    if (!this.worker) return this.direct!.answer(a) as T;
    const id = this.nextId++;
    try { return await new Promise<T>((ok, no) => { this.waiting.set(id, { ok, no }); this.worker!.postMessage({ id, ask: a }); }); }
    catch (e) { if ((e as Error).message === 'worker') return this.direct!.answer(a) as T; throw e; }
  }

  // Stations

  async loadStates(states: string[]): Promise<string[]> {
    const failed: string[] = [];
    await Promise.all(states.filter((s) => !this.loaded.has(s)).map(async (s) => {
      let p = this.loading.get(s);
      if (!p) {
        p = this.feed.load(s).then(async (r) => {
          if (r.generatedAt && (!this.feedDate || r.generatedAt > this.feedDate)) this.feedDate = r.generatedAt;
          await this.ask({ type: 'stations', state: s, list: r.stations });
          this.loaded.add(s);
          this.onStations?.();
        }).finally(() => this.loading.delete(s));
        this.loading.set(s, p);
      }
      await p.catch(() => failed.push(s));
    }));
    return failed;
  }

  allStations(member: boolean) { return this.ask<Station[]>({ type: 'all', teslaMember: member }); }

  // Roads

  private keep(key: string, leg: Leg): CachedLeg {
    const c = { leg, pts: legPoints(leg), climbed: false };
    this.legs.set(key, c);
    if (this.legs.size > 80) this.legs.delete(this.legs.keys().next().value!);
    return c;
  }

  /** One list of legs per road choice. Only the stretches that changed are asked for again. */
  private async roads(points: LatLon[], s: Settings, quick: boolean, signal?: AbortSignal): Promise<CachedLeg[][]> {
    const avoid = `${+s.avoid.tolls}${+s.avoid.highways}${+s.avoid.ferries}`;
    const keys = points.slice(1).map((p, i) => legKey(points[i], p, avoid));
    const known = points.length === 2 ? this.choices.get(keys[0]) : undefined;
    if (known) return known.map((c) => [c]);
    if (points.length === 2 && !quick) {
      const got = await this.services.route(points, { avoid: s.avoid, alternatives: true, quick: false, signal });
      // The stand-in road isn't kept, so the next try asks again.
      if (got[0][0].plain) return got.slice(0, 1).map((legs) => [{ leg: legs[0], pts: legPoints(legs[0]), climbed: false }]);
      const list = got.slice(0, 3).map((legs, i) => (i === 0 ? this.keep(keys[0], legs[0]) : { leg: legs[0], pts: legPoints(legs[0]), climbed: false }));
      this.choices.set(keys[0], list);
      if (this.choices.size > 20) this.choices.delete(this.choices.keys().next().value!);
      return list.map((c) => [c]);
    }
    const out: (CachedLeg | undefined)[] = keys.map((k) => this.legs.get(k));
    for (let i = 0; i < keys.length; i++) {
      if (out[i]) continue;
      let j = i;
      while (j + 1 < keys.length && !out[j + 1]) j++;
      const [legs] = await this.services.route(points.slice(i, j + 2), { avoid: s.avoid, alternatives: false, quick, signal });
      legs.forEach((leg, k) => { out[i + k] = quick || leg.plain ? { leg, pts: legPoints(leg), climbed: false } : this.keep(keys[i + k], leg); });
      i = j;
    }
    return [out as CachedLeg[]];
  }

  private async climb(roads: CachedLeg[][]): Promise<boolean> {
    if (!this.services.elevation) return true;
    const todo = [...new Set(roads.flat())].filter((c) => !c.climbed);
    const results = await Promise.all(todo.map(async (c) => {
      const p = c.pts.points, idx = spread(p, Math.min(Math.max(Math.round(c.pts.km / 3), 2), 700));
      try {
        const m = await this.services.elevation!(p);
        if (!m) return false;
        p.forEach((x, i) => { x.groundM = m[i]; });
        applyElevation(p, idx, idx.map((i) => m[i]));
        c.climbed = true;
        return true;
      } catch { return false; }
    }));
    return results.every(Boolean);
  }

  private async forecast(points: RoutePoint[], untilMs: number): Promise<boolean> {
    if (!this.services.weather) return true;
    const days = Math.min(Math.max(Math.ceil((untilMs - Date.now()) / DAY) + 1, 2), 16);
    if (days > this.cellDays || Date.now() - this.cellsAt > 2 * 3600_000) { this.cells.clear(); this.cellDays = days; this.cellsAt = Date.now(); }
    const need = [...new Set(points.map(cellKey))].filter((k) => !this.cells.has(k));
    if (!need.length) return true;
    try {
      const got = await this.services.weather(need.map(cellCenter), this.cellDays);
      need.forEach((k, i) => { const w = got[i]; if (w) this.cells.set(k, w); });
      return got.every(Boolean);
    } catch { return false; }
  }

  private tollCache = new Map<string, TollRoad[]>();
  /** Looks up toll roads on a finished road and marks them on it. Kept, since it costs a request or more. */
  async tolls(road: Road, tag = true, signal?: AbortSignal): Promise<TollRoad[] | undefined> {
    const t = await this.findTolls(road, signal);
    road.tolls = t;
    road.tollKm = t && tollStretches(road, t);
    road.tollCost = t && estimateTolls(t, tag);
    return t;
  }
  private async findTolls(road: Road, signal?: AbortSignal): Promise<TollRoad[] | undefined> {
    if (!this.services.tolls) return undefined;
    const c = road.coords, key = `${c.length}|${c[0]}|${c[c.length >> 1]}|${c[c.length - 1]}|${Math.round(road.km)}`;
    const known = this.tollCache.get(key);
    if (known) return known;
    try { const t = await this.services.tolls(c, signal); this.tollCache.set(key, t); return t; } catch { return undefined; }
  }

  // Planning

  private options(trip: Trip, s: Settings, leaveAt: number): TripOptions {
    const d = new Date(leaveAt);
    return {
      vehicle: vehicleOf(s), startSoC: trip.startSoC, targetArrivalSoC: trip.arriveSoC, minChargerArrivalSoC: s.minSoC, maxChargeSoC: s.maxSoC, stopsBias: s.stopsBias,
      cheapestMaxExtraMinutes: s.cheapestMaxExtra, operatingCostPerMile: s.operatingCostPerMile, skipDealers: s.skipDealers, preferBiggerSites: s.preferBigger, networks: s.networks,
      maxPricePerKWh: s.maxPrice, minKW: s.minKW, teslaMember: s.teslaMember, useWeather: s.weather, speedFactor: s.speedPct / 100, maxSpeedKmh: s.maxMph * KM_PER_MILE,
      correction: s.usePct / 100, departureMinuteOfDay: d.getHours() * 60 + d.getMinutes(),
    };
  }

  /** Builds and plans every road choice with what is known right now. */
  private async solve(trip: Trip, points: TripPoint[], extra: Map<number, LatLon[]>, roads: CachedLeg[][], s: Settings, leaveAt: number, o: TripOptions): Promise<{ done: Road[]; reach: { coords: [number, number][]; reachKm: number }[] }> {
    const done: Road[] = [], reach: { coords: [number, number][]; reachKm: number }[] = [];
    // Hidden detour points sit between the driver's own, so find which leg end belongs to which place.
    const ownLeg: number[] = [];
    let n = -1;
    points.forEach((_, i) => { if (i) { n += (extra.get(i - 1)?.length ?? 0) + 1; ownLeg.push(n); } });
    for (const legs of roads) {
      const { route, endsKm } = joinLegs(legs.map((c) => c.pts));
      const pointKm = [0, ...ownLeg.map((k) => endsKm[k])];
      const waypoints: PlanWaypoint[] = points.slice(1, -1).flatMap((p, i) => (p.dwell || p.chargeTo ? [{ km: pointKm[i + 1], dwellMinutes: p.dwell, chargeTo: p.chargeTo }] : []));
      let shifts: [number, number][] = [], zones: [number, string][] = [];
      if (s.weather && this.cells.size) {
        const minutes = [0];
        for (let i = 1; i < route.points.length; i++) minutes.push(minutes[i - 1] + ((route.points[i].km - route.points[i - 1].km) / Math.min(route.points[i].speedLimitKmh ?? 100, 130)) * 60);
        let at = 0;
        const pass = (km: number) => {
          while (at < route.points.length - 1 && route.points[at].km < km) at++;
          // Charging takes roughly 22 minutes for every 250 km once the first charge is used up.
          const charging = Math.max(0, km - 200) / 250 * 22;
          const dwell = waypoints.reduce((a, w) => a + (w.km < km ? w.dwellMinutes : 0), 0);
          return leaveAt / 1000 + (minutes[at] + charging + dwell) * 60;
        };
        route.hasWeather = applyWeather(route.points, this.cells, pass);
        ({ shifts, zones } = clockSteps(route.points, this.cells));
      }
      route.hasElevation = legs.every((l) => l.climbed);
      const a = await this.ask<PlanAnswer>({ type: 'plan', req: { route, waypoints, pinned: trip.pinned, avoided: trip.avoided, options: o, clockShift: shifts } });
      const coords = legs.flatMap((l, i) => (i ? l.leg.coords.slice(1) : l.leg.coords));
      if (!a.ok) { reach.push({ coords, reachKm: a.reachKm }); continue; }
      const most = legs.reduce((x, y) => (y.leg.km > x.leg.km ? y : x));
      const left = legs.some((l) => l.leg.left) ? legs.reduce((s, l) => ({ tolls: s.tolls + (l.leg.left?.tolls ?? 0), highways: s.highways + (l.leg.left?.highways ?? 0), ferries: s.ferries + (l.leg.left?.ferries ?? 0) }), { tolls: 0, highways: 0, ferries: 0 }) : undefined;
      done.push({ left, plain: legs.find((l) => l.leg.plain)?.leg.plain, name: most.leg.road, coords, route, score: scoreKWh(energyModel(o), route, a.result.fastest.detourKm), pointKm, km: endsKm.at(-1)!, ...a.result, zones, shifts });
    }
    return { done, reach };
  }

  /**
   * Plans the trip. `draft` gets a first answer before hills and weather arrive. `quick` is for while something is being
   * dragged: one rough road and nothing new fetched but that road.
   */
  async plan(trip: Trip, s: Settings, o: { quick?: boolean; signal?: AbortSignal; draft?: (p: Planned) => void; status?: (t: string) => void } = {}): Promise<Planned> {
    const points = trip.points.filter((p): p is TripPoint => !!p);
    if (points.length < 2) throw new RouteError('Pick a start and a destination.');
    for (let i = 1; i < points.length; i++) if (distanceKm(points[i - 1], points[i]) < 0.05) throw new RouteError(`${points[i].name} is in the trip twice in a row.`);
    const leaveAt = trip.leaveAt && trip.leaveAt > Date.now() ? trip.leaveAt : Date.now();
    const options = this.options(trip, s, leaveAt);
    o.status?.('Finding the road');
    const early = o.quick ? undefined : this.loadStates(this.feed.states(points));
    let roads = await this.roads(points, s, !!o.quick, o.signal);
    o.signal?.throwIfAborted();
    const notes: string[] = [], wayNotes: string[] = [], far: { km?: number } = {}, direct = roads[0], known: Record<string, number>[] = points.slice(1).map(() => ({}));
    let extra = new Map<number, LatLon[]>();
    const every = (list: CachedLeg[][]) => list.flatMap((legs) => legs.flatMap((l) => l.pts.points));
    if (!o.quick) {
      o.status?.('Getting chargers and prices');
      const failed = [...(await early!), ...(await this.loadStates(this.feed.states(every(roads).filter((_, i) => i % 12 === 0))))];
      if (failed.length) notes.push(`The charger list didn’t load for ${[...new Set(failed)].join(', ')}, so stops there are missing. Try again in a minute.`);
      o.signal?.throwIfAborted();
    }
    const answer = (list: Road[], final: boolean): Planned => ({ points, roads: list, road: trip.road >= 0 && trip.road < list.length ? trip.road : bestRoad(list, trip.mode, s), leaveAt, final, notes: [...plainNote(list, s), ...wayNotes, ...notes], options, speedDetourKm: far.km, feedDate: this.feedDate });

    o.status?.('Working out the stops');
    let first = await this.solve(trip, points, extra, roads, s, leaveAt, options);
    o.signal?.throwIfAborted();
    let used = options;
    // Road services know nothing about chargers, so long trips also get a road picked for its chargers.
    const placeKey = points.map((p) => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`).join('>') + JSON.stringify([s.avoid, s.vehicleId, s.port, s.minKW, s.networks, s.maxPrice, s.skipDealers, trip.avoided]);
    let better = this.better.get(placeKey);
    const settled = first.done.length && s.minKW ? Math.max(...first.done.map((r) => r.usedKW ?? Infinity)) : Infinity;
    if (settled < Infinity && !better && !o.quick) {
      o.status?.(`Looking for a road with ${s.minKW} kW chargers`);
      const strict = { ...options, strict: true };
      const found = await this.findAnotherWay(trip, points, direct, s, leaveAt, strict, [], points.slice(1).map(() => ({})), o, undefined, 4).catch(() => undefined);
      o.signal?.throwIfAborted();
      if (found) this.remember(placeKey, better = { extra: found.extra, roads: found.roads, strict: true });
    }
    if (first.done.length && !better && !o.quick && weak(planOf(first.done[bestRoad(first.done, 'fastest', s)], 'fastest'))) {
      o.status?.('Looking for a road with better chargers');
      better = await this.viaChargers(points, roads[0], s, settled < Infinity ? { ...options, minKW: settled } : options, trip.avoided, true, o.signal).catch(() => undefined);
      o.signal?.throwIfAborted();
      if (better?.roads.some((l) => l.some((c) => c.leg.plain))) better = undefined;
      if (better) this.remember(placeKey, better);
    }
    const withBetter = async (list: Road[]) => {
      if (!better || !list.length) return list;
      const { done } = await this.solve(trip, points, better.extra, better.roads, s, leaveAt, options);
      for (const r of done) r.name = 'Best chargers';
      const quickest = Math.min(...list.map((r) => r.fastest.totalMinutes));
      return [...list, ...done.filter((r) => (r.fastest.totalMinutes < quickest * 1.12 || list.every((x) => (x.usedKW ?? Infinity) < (r.usedKW ?? Infinity))) && list.every((x) => Math.abs(x.km - r.km) > 4 || x.usedKW !== r.usedKW))].slice(0, 4);
    };
    first.done = await withBetter(first.done);
    if (!first.done.length) {
      if (o.quick) throw new NoWayError('Not enough chargers on this road', first.reach[0]);
      const found = await this.acrossGap(trip, points, direct, s, leaveAt, options, wayNotes, known, o, undefined, far);
      if (!found) throw await this.explain(first.reach, points, trip, roads, s, leaveAt, options);
      ({ first, roads, extra, used } = found);
    }
    if (o.quick) return answer(first.done, false);
    o.draft?.(answer(first.done, false));

    o.status?.('Adding hills and weather');
    const longest = Math.max(...first.done.map((r) => r.fastest.totalMinutes));
    const beyond = leaveAt > Date.now() + 15 * DAY;
    const all = better ? [...roads, ...better.roads] : roads;
    const [climbed, sky] = await Promise.all([this.climb(all), s.weather && !beyond ? this.forecast(every(all), leaveAt + longest * 60_000 * 1.3) : true]);
    o.signal?.throwIfAborted();
    if (!climbed) notes.push('Hills didn’t load, so this assumes flat road. Leave with a little more than it says.');
    if (s.weather && beyond) notes.push('The forecast only reaches 16 days out, so this assumes mild, calm weather for now.');
    else if (!sky) notes.push('Some of the forecast didn’t load, so parts of this assume mild, calm weather.');
    const last = await this.solve(trip, points, extra, roads, s, leaveAt, used);
    last.done = await withBetter(last.done);
    o.signal?.throwIfAborted();
    const ready = async (list: CachedLeg[][]) => { await Promise.all([this.climb(list), s.weather && !beyond ? this.forecast(every(list), leaveAt + longest * 60_000 * 1.3) : true]); };
    if (better?.strict && last.done.length && last.done.every((r) => r.usedKW != null)) {
      // Hills or cold broke the road that kept to the speed asked for, so look once more with them counted.
      const found = await this.findAnotherWay(trip, points, direct, s, leaveAt, { ...options, strict: true }, [], points.slice(1).map(() => ({})), o, ready, 4).catch(() => undefined);
      o.signal?.throwIfAborted();
      if (found) { this.remember(placeKey, better = { extra: found.extra, roads: found.roads, strict: true }); last.done = await withBetter(last.done.filter((r) => r.name !== 'Best chargers')); }
    }
    if (last.done.length) return answer(last.done, true);
    // Hills or cold used up the margin the first answer had.
    const found = await this.acrossGap(trip, points, direct, s, leaveAt, options, wayNotes, known, o, ready, far);
    if (!found) throw await this.explain(last.reach, points, trip, roads, s, leaveAt, options);
    return answer(found.first.done, true);
  }

  private calmLegs = new Map<string, CachedLeg[]>();
  /**
   * Efficient's one extra road. The road service only offers quick ones, so the one without highways, usually slower and
   * steadier, is asked for by itself. It's dropped before any other lookup when it takes too long.
   */
  async withoutHighways(trip: Trip, s: Settings, p: Planned, signal?: AbortSignal): Promise<Road | undefined> {
    const base = suggest(p, 'fastest', s), points = p.points;
    const apart = points.slice(1).reduce((a, x, i) => a + distanceKm(points[i], x), 0);
    const fast = base.route.points.reduce((a, x, i, all) => a + (i && (x.speedLimitKmh ?? 0) > 95 ? x.km - all[i - 1].km : 0), 0);
    // Across half the country without a highway always takes far too long.
    if (s.avoid.highways || base.plain || fast < 3 || apart > 1300) return undefined;
    const key = points.map((x) => `${x.lat.toFixed(4)},${x.lon.toFixed(4)}`).join('>') + `|${+s.avoid.tolls}${+s.avoid.ferries}`;
    let legs = this.calmLegs.get(key);
    if (!legs) {
      const [found] = await this.services.route(points, { avoid: { ...s.avoid, highways: true }, alternatives: false, quick: true, signal });
      signal?.throwIfAborted();
      legs = found.some((l) => l.plain) ? [] : found.map((leg) => ({ leg, pts: legPoints(leg), climbed: false }));
      this.calmLegs.set(key, legs);
      if (this.calmLegs.size > 12) this.calmLegs.delete(this.calmLegs.keys().next().value!);
    }
    if (!legs.length) return undefined;
    const { route } = joinLegs(legs.map((l) => l.pts)), driving = new RouteEnergy(route, energyModel(p.options)).minutes(0, route.points.at(-1)!.km);
    if (driving > longest(base.fastest.totalMinutes) || p.roads.some((r) => Math.abs(r.km - route.points.at(-1)!.km) < 0.3)) return undefined;
    await this.loadStates(this.feed.states(route.points.filter((_, i) => i % 12 === 0)));
    await Promise.all([this.climb([legs]), s.weather && this.cells.size ? this.forecast(route.points, p.leaveAt + base.fastest.totalMinutes * 78_000) : true]);
    signal?.throwIfAborted();
    const { done } = await this.solve(trip, points, new Map(), [legs], s, p.leaveAt, p.options);
    signal?.throwIfAborted();
    return done[0] && { ...done[0], calm: true };
  }

  private better = new Map<string, Better>();
  private remember(key: string, way: Better) { this.better.set(key, way); if (this.better.size > 12) this.better.delete(this.better.keys().next().value!); }
  /** The road through the quickest chain of chargers, or undefined when that's the direct road anyway. */
  private async viaChargers(points: TripPoint[], direct: CachedLeg[], s: Settings, options: TripOptions, avoided: number[], fast: boolean, signal?: AbortSignal, known: Record<string, number>[] = [], margins: number[] = []) {
    // Every state the chain might want. Sampled closely and wide on long trips, since a missing state looks like a gap.
    const box = points.slice(1).flatMap((p, i) => {
      const a = points[i], km = distanceKm(a, p), n = Math.max(4, Math.ceil(km / 120)), wide = km > 900 ? [2, 4] : [2];
      return Array.from({ length: n + 1 }, (_, k) => ({ lat: a.lat + ((p.lat - a.lat) * k) / n, lon: a.lon + ((p.lon - a.lon) * k) / n }))
        .flatMap((m) => [m, ...wide.flatMap((w) => [{ lat: m.lat + w, lon: m.lon }, { lat: m.lat - w, lon: m.lon }, { lat: m.lat, lon: m.lon + w * 1.2 }, { lat: m.lat, lon: m.lon - w * 1.2 }])]);
    });
    await this.loadStates(this.feed.states(box));
    signal?.throwIfAborted();
    const road = new RouteLocator(joinLegs(direct.map((c) => c.pts)).route.points, 2.5);
    const extra = new Map<number, LatLon[]>(), chains: Station[][] = [];
    for (let i = 0; i < points.length - 1; i++) {
      const look = (margin: number) => this.ask<Station[] | undefined>({ type: 'chain', from: points[i], to: points[i + 1], options: { ...options, startSoC: i ? Math.min(options.maxChargeSoC, 80) : options.startSoC, minKW: fast ? Math.max(options.minKW, 100) : options.minKW }, avoided, known: known[i], margin });
      const margin = margins[i] ?? 1, chain = (await look(margin)) ?? (margin < 1 ? await look(1) : undefined);
      chains.push(chain ?? []);
      const off = (chain ?? []).filter((c) => !road.locate(c.lat, c.lon));
      if (off.length) extra.set(i, off.slice(0, 40).map((c) => ({ lat: c.lat, lon: c.lon })));
    }
    if (!extra.size) return undefined;
    return { extra, roads: await this.through(points, extra, s, signal), chains };
  }

  private async through(points: TripPoint[], extra: Map<number, LatLon[]>, s: Settings, signal?: AbortSignal) {
    const roads = await this.roads(points.flatMap((p, i) => [p as LatLon, ...(extra.get(i) ?? [])]), s, false, signal);
    await this.loadStates(this.feed.states(roads.flatMap((l) => l.flatMap((c) => c.pts.points.filter((_, i) => i % 12 === 0)))));
    return roads;
  }

  /** Finds a way when the direct road has none, keeping as close to the charger speed asked for as makes sense. */
  private async acrossGap(trip: Trip, points: TripPoint[], direct: CachedLeg[], s: Settings, leaveAt: number, options: TripOptions, notes: string[], known: Record<string, number>[], o: { signal?: AbortSignal; status?: (t: string) => void }, ready: ((roads: CachedLeg[][]) => Promise<void>) | undefined, far: { km?: number }) {
    if (!options.minKW) return this.findAnotherWay(trip, points, direct, s, leaveAt, options, notes, known, o, ready);
    type Way = NonNullable<Awaited<ReturnType<Session['findAnotherWay']>>>;
    const length = (w: Way) => Math.min(...w.first.done.map((r) => r.km)), minutes = (w: Way) => Math.min(...w.first.done.map((r) => r.fastest.totalMinutes));
    const at = async (minKW: number) => {
      const said: string[] = [];
      o.status?.(minKW ? `Looking for a way with ${minKW} kW chargers` : 'Looking for a way with more chargers');
      const way = await this.findAnotherWay(trip, points, direct, s, leaveAt, { ...options, minKW, strict: !!minKW }, said, points.slice(1).map(() => ({})), o, ready, minKW ? 4 : undefined);
      return way && { way, said };
    };
    far.km = undefined;
    let pick = await at(options.minKW);
    if (!pick || length(pick.way) > direct.reduce((a, c) => a + c.pts.km, 0) * 1.15) {
      const asked = pick, any = await at(0);
      if (any && asked && !worthIt(minutes(asked.way), minutes(any.way))) { far.km = length(asked.way) - length(any.way); pick = undefined; }
      for (const kw of SPEEDS.filter((x) => x && x < options.minKW).reverse()) {
        if (pick || !any) break;
        const next = await at(kw);
        if (next && worthIt(minutes(next.way), minutes(any.way))) pick = next;
      }
      pick ??= any;
    }
    if (!pick) return undefined;
    notes.splice(0, notes.length, ...pick.said);
    // Planned again with the speed that was asked for, so each road says what it had to settle for.
    const used = { ...pick.way.used, minKW: options.minKW, strict: undefined }, first = await this.solve(trip, points, pick.way.extra, pick.way.roads, s, leaveAt, used);
    return first.done.length ? { ...pick.way, first, used } : pick.way;
  }

  /** The direct road can't be driven with these limits: look for a charger chain off it, then accept thinner margins. */
  private async findAnotherWay(trip: Trip, points: TripPoint[], direct: CachedLeg[], s: Settings, leaveAt: number, options: TripOptions, notes: string[], known: Record<string, number>[], o: { signal?: AbortSignal; status?: (t: string) => void }, ready?: (roads: CachedLeg[][]) => Promise<void>, rounds = 8 + 2 * (points.length - 2)) {
    notes.length = 0;
    if (!options.strict) o.status?.('Looking for a way with more chargers');
    const thin = { ...options, minChargerArrivalSoC: Math.min(options.minChargerArrivalSoC, 5), targetArrivalSoC: Math.min(options.targetArrivalSoC, 5), maxChargeSoC: 100 };
    // The first chain is a guess from straight lines. When its road is longer than guessed, tell it the real lengths and
    // ask again, so it stops cutting through mountains and finds the interstate with chargers on it.
    // Each round also leaves a little more battery to spare, since hills, cold and wind take their share.
    const ways: NonNullable<Awaited<ReturnType<Session['viaChargers']>>>[] = [];
    const margins = points.slice(1).map(() => (ready ? 0.92 : 1));
    let last = '';
    // Roads that avoid something come slowly, so the search runs on usual ones and only a chain that works is asked for again.
    const picky = s.avoid.tolls || s.avoid.highways || s.avoid.ferries, usual = picky ? { ...s, avoid: { tolls: false, highways: false, ferries: false } } : s;
    let short = 0;
    const works = async (way: (typeof ways)[number]) => {
      await ready?.(way.roads);
      o.signal?.throwIfAborted();
      const { done, reach } = await this.solve(trip, points, way.extra, way.roads, s, leaveAt, options);
      // Which part of the trip it ran short on, so only that part gets more to spare.
      let at = 0, km = 0;
      if (!done.length) for (short = 0; short < points.length - 2; short++) { const n = (way.extra.get(short)?.length ?? 0) + 1; km += way.roads[0].slice(at, at + n).reduce((a, c) => a + c.pts.km, 0); at += n; if (km > (reach[0]?.reachKm ?? 0) + 1) break; }
      return done.length > 0;
    };
    const asAsked = async (way: (typeof ways)[number]) => (picky ? { ...way, roads: await this.through(points, way.extra, s, o.signal) } : way);
    // A charger at a plaza on a turnpike can only be had by paying, so the search leaves it out.
    const skip = [...trip.avoided];
    const paid = (way: (typeof ways)[number]) => {
      const found: number[] = [];
      let at = 0;
      way.chains.forEach((chain, i) => { const via = way.extra.get(i) ?? []; via.forEach((v, k) => { const [a, b] = [way.roads[0][at + k], way.roads[0][at + k + 1]].map((c) => c?.leg); if (s.avoid.tolls && (a?.left?.tolls ?? 0) > 3 && (b?.left?.tolls ?? 0) > 3) { const c = chain.find((x) => x.lat === v.lat && x.lon === v.lon); if (c) found.push(c.id); } }); at += via.length + 1; });
      return found;
    };
    let guess: (typeof ways)[number] | undefined, firstGuess: typeof guess;
    for (let round = 0; round < rounds; round++) {
      let way = await this.viaChargers(points, direct, usual, options, skip, false, o.signal, known, margins);
      o.signal?.throwIfAborted();
      if (!way) break;
      const chain = way.chains.map((c) => c.map((x) => x.id).join()).join('|'), again = chain === last;
      guess = way; firstGuess ??= way; last = chain;
      if (!again && await works(way)) {
        way = await asAsked(way);
        const plaza = picky ? paid(way) : [];
        if (plaza.length && !skip.includes(plaza[0])) { skip.push(...plaza); ways.push(way); continue; }
        if (!picky || await works(way)) { ways.splice(0, ways.length, way); break; }
        ways.push(way);
      }
      this.learnHops(points, way, known);
      if (round || again) margins[short] -= 0.05;
    }
    if (!ways.length && guess && firstGuess) ways.push(...(await Promise.all([...new Set([firstGuess, guess])].map(asAsked))));
    for (const used of options.strict ? [options] : [options, thin]) {
      for (const { extra, roads } of ways.slice(-3).reverse()) {
        const first = await this.solve(trip, points, extra, roads, s, leaveAt, used);
        if (first.done.length) {
          const added = Math.round((first.done[0].km - direct.reduce((a, c) => a + c.pts.km, 0)) / KM_PER_MILE);
          notes.push(`The direct road has a gap your car can’t cross, so this goes ${added > 5 ? `${added} miles out of the way` : 'a slightly different way'} to reach chargers.`);
          if (used === thin) notes.push(`It still cuts it close: the lowest point is ${Math.round(first.done[0].fastest.lowestSoC)}%.`);
          return { first, roads, extra, used };
        }
      }
    }
    if (options.strict) return undefined;
    const none = new Map<number, LatLon[]>();
    const first = await this.solve(trip, points, none, [direct], s, leaveAt, thin);
    if (!first.done.length) return undefined;
    notes.push(`This one cuts it close. The lowest point is ${Math.round(first.done[0].fastest.lowestSoC)}%, under your usual limit. Driving slower or starting fuller helps.`);
    return { first, roads: [direct], extra: none, used: thin };
  }

  /** Notes how long each hop of a chain of chargers really is by road. */
  private learnHops(points: TripPoint[], way: { extra: Map<number, LatLon[]>; roads: CachedLeg[][]; chains: Station[][] }, known: Record<string, number>[]) {
    let at = 0;
    way.chains.forEach((chain, i) => {
      const n = (way.extra.get(i)?.length ?? 0) + 1, { route, endsKm } = joinLegs(way.roads[0].slice(at, at + n).map((c) => c.pts)), road = new RouteLocator(route.points, 3);
      at += n;
      let from = 0, id = 0;
      for (const c of chain) { const km = road.locate(c.lat, c.lon)?.routeKm; if (km === undefined) { id = NaN; continue; } if (!Number.isNaN(id) && km > from) known[i][hopKey(id, c.id)] = km - from; from = km; id = c.id; }
      if (!Number.isNaN(id)) known[i][hopKey(id, -1)] = endsKm.at(-1)! - from;
    });
  }

  /** Says how far the car gets, and whether an adapter would open a way through. */
  private async explain(reach: { coords: [number, number][]; reachKm: number }[], points: TripPoint[], trip: Trip, roads: CachedLeg[][], s: Settings, leaveAt: number, options: TripOptions): Promise<NoWayError> {
    const far = reach.reduce((a, b) => (b.reachKm > a.reachKm ? b : a), reach[0]);
    const miles = Math.round((far?.reachKm ?? 0) / KM_PER_MILE), v = options.vehicle;
    const missing = (['CCS1', 'NACS'] as const).find((x) => v.port !== x && !v.adapters.includes(x));
    if (missing) {
      const { done } = await this.solve(trip, points, new Map(), roads, s, leaveAt, { ...options, vehicle: { ...v, adapters: [...v.adapters, missing] } });
      if (done.length) {
        const n = missing === 'CCS1' ? 'CCS' : missing, own = v.port === 'CCS1' ? 'CCS' : v.port;
        const e = new NoWayError(`The chargers your car can use with its ${own} port alone are too far apart on this road. With a ${n} adapter there’s a way.`, far);
        e.adapter = missing;
        return e;
      }
    }
    return new NoWayError(`Your car can get about ${miles} miles from ${points[0].name}, and then there’s no charger it can reach. Try starting with more battery or adding a stop to steer around the gap.`, far);
  }
}

/** Says so when the road shown isn't the one that was asked for. */
function plainNote(roads: Road[], s: Settings): string[] {
  const why = roads.find((r) => r.plain)?.plain, a = s.avoid;
  if (!why) return [];
  const what = [a.tolls && 'tolls', a.highways && 'highways', a.ferries && 'ferries'].filter(Boolean).join(' or ');
  return [why === 'refused' ? `There’s no way to make all of this trip without ${what}, so part of it is the usual road.` : `The free service that finds roads without ${what} isn’t answering, so this is the usual road and may have some. Try again in a minute.`];
}

/** Finds where toll pieces sit along a road and joins the ones that touch. */
export function tollStretches(road: Pick<Road, 'route'>, tolls: TollRoad[]): [number, number][] {
  const at = new RouteLocator(road.route.points, 1);
  const all: [number, number][] = [];
  for (const t of tolls) for (const c of t.pieces) {
    const a = at.locate(c[0][1], c[0][0]), b = at.locate(c[c.length - 1][1], c[c.length - 1][0]);
    if (a && b && b.routeKm > a.routeKm) all.push([a.routeKm, b.routeKm]);
  }
  all.sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const s of all) { const e = out.at(-1); if (e && s[0] <= e[1] + 1.5) e[1] = Math.max(e[1], s[1]); else out.push([...s]); }
  return out;
}
