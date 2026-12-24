import { ChargeTable, coldChargeFactor } from './charge';
import { RouteEnergy, type EnergyModel, type LegWeather } from './energy';
import { totalKm, type DrivingRoute } from './geo';
import { comparePrice, isTeslaSite, priceAt, sessionCost, type Charger, type PriceInfo } from './pricing';

/** One of the driver's own stops, placed along the route. */
export interface PlanWaypoint {
  km: number;
  dwellMinutes: number;
  /** Leaves with at least this much because the car charges there, for example overnight at a hotel. */
  chargeTo?: number;
}

/** A charger the driver chose. It is always stopped at, and leaves at `departSoC` when that is set. */
export interface PinnedCharger { id: number; departSoC?: number }

export interface PlannerInput {
  route: DrivingRoute;
  chargers: Charger[];
  model: EnergyModel;
  startSoC: number;
  targetArrivalSoC: number;
  minChargerArrivalSoC: number;
  /** Dollars per hour you'd pay to save time. Higher favors speed over price. */
  valueOfTimePerHour?: number;
  stopOverheadMinutes?: number;
  /** Extra minutes counted against each stop when choosing (not shown as time). Higher = fewer, longer stops. */
  stopPenaltyMinutes?: number;
  socStep?: number;
  maxChargeSoC?: number;
  chargingEfficiency?: number;
  /** Local minute of the day at the start, so time of day prices use the time you reach each charger. */
  departureMinuteOfDay?: number;
  /** Minutes to add to the clock at a point on the route when it's in another time zone. */
  clockShiftAt?: (km: number) => number;
  /** Dollars per km driven off the route and back (wear, tires, depreciation). Electricity is counted separately. */
  detourCostPerKm?: number;
  pruneByPrice?: boolean;
  waypoints?: PlanWaypoint[];
  pinned?: PinnedCharger[];
  /** Smallest charge worth pulling off for, percent. */
  minChargePct?: number;
  /** Count sites with one to three stalls as riskier, since one car or one fault can block them. */
  preferBiggerSites?: boolean;
  /** Use a car dealer only when it saves this many minutes over anything else. */
  dealerPenaltyMinutes?: number;
}

export interface PlannedStop {
  charger: Charger;
  routeKm: number;
  arriveSoC: number;
  departSoC: number;
  chargeMinutes: number;
  energyKWh: number;
  cost: number;
  price: PriceInfo;
  driveMinutesFromPrevious: number;
  legWeather?: LegWeather;
  legSpeedKmh: number;
  pinned: boolean;
}

/** Battery along the route: percent at each km, with two entries at the same km where the car charges. */
export type SocPoint = [km: number, soc: number];

export interface TripPlan {
  stops: PlannedStop[];
  arrivalSoC: number;
  driveMinutes: number;
  chargeMinutes: number;
  overheadMinutes: number;
  waypointMinutes: number;
  totalMinutes: number;
  totalCost: number;
  totalKm: number;
  totalKWh: number;
  detourKm: number;
  finalLegMinutes: number;
  finalLegKWh: number;
  weather?: LegWeather;
  finalLegWeather?: LegWeather;
  finalLegSpeedKmh: number;
  soc: SocPoint[];
  /** Minutes of driving from the start to each entry of `soc`, stops left out. */
  lowestSoC: number;
}

export class UnreachableError extends Error {
  constructor(public maxReachKm: number) { super('No charging stops reach the destination with these limits.'); }
}

/** Keeps one station within each 2 km stretch so the search stays small: the strongest, or the cheapest. */
export function prune(chargers: Charger[], byPrice = false, keep: Set<number> = new Set()): Charger[] {
  const stronger = (c: Charger, e: Charger) => c.kw > e.kw || (c.kw === e.kw && c.detourKm < e.detourKm);
  const buckets = new Map<number, Charger>();
  const kept: Charger[] = [];
  for (const c of chargers) {
    if (keep.has(c.id)) { kept.push(c); continue; }
    const k = Math.floor(c.routeKm / 2);
    const e = buckets.get(k);
    let better = !e;
    if (e) {
      const d = comparePrice(c) - comparePrice(e);
      better = byPrice ? d < -0.02 || (Math.abs(d) <= 0.02 && stronger(c, e)) : stronger(c, e);
    }
    if (better) buckets.set(k, c);
  }
  return [...buckets.values(), ...kept];
}

/** Binary heap over plain arrays. Searches push hundreds of thousands of entries, so no objects. */
class Heap {
  private p: number[] = [];
  private v: number[] = [];
  get size() { return this.p.length; }
  push(value: number, priority: number) {
    const { p, v } = this;
    let i = p.length;
    p.push(priority); v.push(value);
    while (i > 0) {
      const q = (i - 1) >> 1;
      if (p[q] <= priority) break;
      p[i] = p[q]; v[i] = v[q]; i = q;
    }
    p[i] = priority; v[i] = value;
  }
  popPriority = 0;
  pop(): number {
    const { p, v } = this;
    const top = v[0];
    this.popPriority = p[0];
    const lp = p.pop()!, lv = v.pop()!;
    const n = p.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && p[c + 1] < p[c]) c++;
        if (p[c] >= lp) break;
        p[i] = p[c]; v[i] = v[c]; i = c;
      }
      p[i] = lp; v[i] = lv;
    }
    return top;
  }
}

interface Node { km: number; detourKm: number; charger?: Charger; chargeTo?: number; required: boolean; departSoC?: number; riskMinutes: number }

const SLOTS = 1001;

/**
 * Shortest-path search over (place, battery) states.
 * Cost = drive time + stop overhead + charge time + money divided by the value of time.
 * Pinned chargers and stops where the car charges can't be driven past.
 */
export function plan(input: PlannerInput): TripPlan {
  const vot = Math.max(input.valueOfTimePerHour ?? 25, 1);
  const overhead = input.stopOverheadMinutes ?? 4;
  const penalty = input.stopPenaltyMinutes ?? 0;
  const socStep = input.socStep ?? 5;
  const maxSoC = input.maxChargeSoC ?? 100;
  const eff = input.chargingEfficiency ?? 0.92;
  const minCharge = input.minChargePct ?? 5;
  const { route, model } = input;
  const profile = model.profile;
  const total = totalKm(route);
  const energy = new RouteEnergy(route, model);
  const usable = profile.usableKWh;
  const detourKWhPerKm = model.whPerKm(50) / 1000;
  const secondsPerDollar = 3600 / vot;
  const detourCost = input.detourCostPerKm ?? 0;

  const pins = new Map((input.pinned ?? []).map((p) => [p.id, p]));
  const usableChargers = input.chargers.filter((c) => c.routeKm > 0.5 && c.routeKm < total - 0.5);
  const nodes: Node[] = prune(usableChargers, input.pruneByPrice, new Set(pins.keys())).map((c) => ({
    km: c.routeKm, detourKm: c.detourKm, charger: c, required: !c.again && pins.has(c.id), departSoC: c.again ? undefined : pins.get(c.id)?.departSoC,
    riskMinutes: (input.preferBiggerSites ? (c.stalls <= 1 ? 12 : c.stalls <= 3 ? 4 : 0) : 0) + (c.dealer ? input.dealerPenaltyMinutes ?? 0 : 0),
  }));
  const waypoints = [...(input.waypoints ?? [])].sort((a, b) => a.km - b.km);
  for (const w of waypoints) if (w.chargeTo) nodes.push({ km: Math.min(Math.max(w.km, 0.01), total - 0.01), detourKm: 0, chargeTo: w.chargeTo, required: true, riskMinutes: 0 });
  nodes.sort((a, b) => a.km - b.km);
  nodes.unshift({ km: 0, detourKm: 0, required: true, riskMinutes: 0 });
  nodes.push({ km: total, detourKm: 0, required: true, riskMinutes: 0 });
  const last = nodes.length - 1;

  const kWhAt = nodes.map((n) => energy.kWh(0, n.km));
  const minAt = nodes.map((n) => energy.minutes(0, n.km));
  const dwellAt = nodes.map((n) => waypoints.reduce((a, w) => a + (w.km <= n.km ? w.dwellMinutes : 0), 0));
  /** The first place after each one that can't be skipped. */
  const mustStop = new Int32Array(last + 1);
  for (let i = last - 1, next = last; i >= 0; i--) { mustStop[i] = next; if (nodes[i].required) next = i; }

  const tables = new Map<string, ChargeTable>();
  const nodeTable = nodes.map((n) => {
    if (!n.charger) return undefined;
    const scale = model.opts.useWeather ? coldChargeFactor(energy.temperatureAt(n.km)) : 1;
    const cap = isTeslaSite(n.charger.network) ? profile.teslaCapKW ?? Infinity : Infinity;
    const k = `${Math.round(n.charger.kw)}:${Math.round(scale * 100)}:${cap}`;
    let t = tables.get(k);
    if (!t) { t = new ChargeTable(profile, n.charger.kw, scale, cap); tables.set(k, t); }
    return t;
  });

  const size = nodes.length * SLOTS;
  const best = new Float64Array(size).fill(Infinity);
  const socOf = new Float64Array(size);
  const elapsedOf = new Float64Array(size);
  const from = new Int32Array(size).fill(-1);
  const arriveOf = new Float64Array(size);
  const chargeOf = new Float64Array(size);
  const costOf = new Float64Array(size);
  const driveOf = new Float64Array(size);
  const slot = (node: number, soc: number) => node * SLOTS + Math.min(Math.max(Math.round(soc * 10), 0), SLOTS - 1);
  const start = slot(0, input.startSoC);
  best[start] = 0; socOf[start] = input.startSoC;
  const heap = new Heap();
  heap.push(start, 0);
  let reachKm = 0, goal = -1;
  const minArrive = input.minChargerArrivalSoC;
  const departs: number[] = [];

  while (heap.size) {
    const s = heap.pop();
    const cost = heap.popPriority;
    if (cost > best[s] + 1e-9) continue;
    const i = Math.floor(s / SLOTS);
    if (i === last) { goal = s; break; }
    const soc = socOf[s], elapsed = elapsedOf[s], a = nodes[i];

    for (let j = i + 1; j <= mustStop[i]; j++) {
      const b = nodes[j];
      const off = a.detourKm + b.detourKm;
      const arrive = soc - ((kWhAt[j] - kWhAt[i] + off * detourKWhPerKm) / usable) * 100;
      if (arrive < minArrive - 40) break;
      if (arrive >= 0 && b.km > reachKm) reachKm = b.km;
      const drive = minAt[j] - minAt[i] + (off / 40) * 60;
      const base = cost + drive * 60 + off * detourCost * secondsPerDollar;

      if (j === last) {
        if (arrive < input.targetArrivalSoC - 1e-6) continue;
        const t = slot(j, arrive);
        if (base < best[t]) { best[t] = base; socOf[t] = arrive; arriveOf[t] = arrive; driveOf[t] = drive; from[t] = s; heap.push(t, base); }
        continue;
      }
      if (arrive < minArrive - 1e-6) continue;
      const at = elapsed + drive + dwellAt[j] - dwellAt[i];

      if (!b.charger) {
        const leave = Math.max(arrive, b.chargeTo!);
        const t = slot(j, leave);
        if (base < best[t]) { best[t] = base; socOf[t] = leave; arriveOf[t] = arrive; chargeOf[t] = 0; costOf[t] = 0; driveOf[t] = drive; elapsedOf[t] = at; from[t] = s; heap.push(t, base); }
        continue;
      }

      departs.length = 0;
      if (b.departSoC != null) departs.push(Math.max(b.departSoC, Math.min(arrive + 1, 100)));
      else {
        const need = Math.ceil(input.targetArrivalSoC + ((kWhAt[last] - kWhAt[j] + b.detourKm * detourKWhPerKm) / usable) * 100 + 0.5);
        // Never charge past what the rest of the trip needs, but a charge that small still counts as one stop.
        const most = Math.min(maxSoC, Math.max(need, Math.ceil(arrive + minCharge)));
        for (let d = Math.floor(arrive / socStep) * socStep + socStep; d <= most + 1e-9; d += socStep) if (d >= arrive + minCharge) departs.push(d);
        if (most >= arrive + minCharge && departs[departs.length - 1] !== most) departs.push(most);
      }
      const minute = input.departureMinuteOfDay == null ? undefined
        : (((input.departureMinuteOfDay + Math.round(at + (input.clockShiftAt?.(b.km) ?? 0))) % 1440) + 1440) % 1440;
      const price = priceAt(b.charger.price, minute);
      const table = nodeTable[j]!;
      for (const depart of departs) {
        const minutes = table.minutes(arrive, depart);
        const kWh = ((depart - arrive) / 100) * usable;
        const money = sessionCost(price, kWh / eff, minutes);
        const c = base + (overhead + penalty + b.riskMinutes + minutes) * 60 + (money + (vot <= 5 ? b.riskMinutes / 6 : 0)) * secondsPerDollar;
        const t = slot(j, depart);
        if (c < best[t]) {
          best[t] = c; socOf[t] = depart; arriveOf[t] = arrive; chargeOf[t] = minutes; costOf[t] = money; driveOf[t] = drive;
          elapsedOf[t] = at + overhead + minutes; from[t] = s; heap.push(t, c);
        }
      }
    }
  }
  if (goal < 0) throw new UnreachableError(reachKm);

  const path: number[] = [];
  for (let s = goal; s >= 0; s = from[s]) path.push(s);
  path.reverse();

  const weatherOn = model.opts.useWeather && route.hasWeather;
  const stops: PlannedStop[] = [];
  const soc: SocPoint[] = [[0, input.startSoC]];
  let prevStopKm = 0, driveSince = 0, driveTotal = 0;
  for (let p = 1; p < path.length; p++) {
    const s = path[p], a = nodes[Math.floor(path[p - 1] / SLOTS)], b = nodes[Math.floor(s / SLOTS)];
    // Battery every few km between the two, for the chart.
    const leaving = socOf[path[p - 1]];
    const pieces = Math.max(1, Math.round((b.km - a.km) / 6));
    const out = (a.detourKm * detourKWhPerKm) / usable * 100;
    for (let q = 1; q < pieces; q++) { const km = a.km + ((b.km - a.km) * q) / pieces; soc.push([km, leaving - out - (energy.kWh(a.km, km) / usable) * 100]); }
    soc.push([b.km, arriveOf[s]]);
    driveSince += driveOf[s]; driveTotal += driveOf[s];
    if (b.charger) {
      const minuteBase = input.departureMinuteOfDay;
      const at = elapsedOf[s] - overhead - chargeOf[s];
      const minute = minuteBase == null ? undefined : (((minuteBase + Math.round(at + (input.clockShiftAt?.(b.km) ?? 0))) % 1440) + 1440) % 1440;
      stops.push({
        charger: b.charger, routeKm: b.km, arriveSoC: arriveOf[s], departSoC: socOf[s], chargeMinutes: chargeOf[s],
        energyKWh: ((socOf[s] - arriveOf[s]) / 100) * usable, cost: costOf[s], price: priceAt(b.charger.price, minute),
        driveMinutesFromPrevious: driveSince, legWeather: weatherOn ? energy.weather(prevStopKm, b.km) : undefined,
        legSpeedKmh: energy.averageSpeedKmh(prevStopKm, b.km), pinned: b.required,
      });
      prevStopKm = b.km; driveSince = 0;
    }
    if (p < path.length - 1) soc.push([b.km, socOf[s]]);
  }
  const charge = stops.reduce((a, s) => a + s.chargeMinutes, 0);
  const dwell = waypoints.reduce((a, w) => a + w.dwellMinutes, 0);
  return {
    stops, arrivalSoC: socOf[goal], driveMinutes: driveTotal, chargeMinutes: charge, overheadMinutes: stops.length * overhead, waypointMinutes: dwell,
    totalMinutes: driveTotal + charge + stops.length * overhead + dwell, totalCost: stops.reduce((a, s) => a + s.cost, 0), totalKm: total,
    totalKWh: energy.kWh(0, total), detourKm: stops.reduce((a, s) => a + 2 * s.charger.detourKm, 0),
    finalLegMinutes: driveSince, finalLegKWh: energy.kWh(prevStopKm, total),
    weather: weatherOn ? energy.weather(0, total) : undefined, finalLegWeather: weatherOn ? energy.weather(prevStopKm, total) : undefined,
    finalLegSpeedKmh: energy.averageSpeedKmh(prevStopKm, total), soc, lowestSoC: Math.min(...soc.map((x) => x[1])),
  };
}
