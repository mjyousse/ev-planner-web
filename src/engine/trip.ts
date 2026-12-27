import { EnergyModel } from './energy';
import { RouteLocator, distanceKm, totalKm, type DrivingRoute, type LatLon } from './geo';
import { plan, UnreachableError, type PinnedCharger, type PlannerInput, type PlanWaypoint, type TripPlan } from './planner';
import { comparePrice, estimatePrice, feedPrice, feedStationId, isTeslaSite, networkPowerKW, openToOthers, teslaSiteOpen, type Charger, type FeedStation, type Station } from './pricing';
import { parsePlugs, plugFits } from './plugs';
import { fastEnough, SPEEDS } from './speed';
import { isTeslaCar, type VehicleProfile } from './vehicles';

export const KM_PER_MILE = 1.609344;

export interface TripOptions {
  vehicle: VehicleProfile;
  startSoC: number;
  targetArrivalSoC: number;
  minChargerArrivalSoC: number;
  maxChargeSoC: number;
  /** 0 = fewest stops, 1 = shortest charges. */
  stopsBias: number;
  /** Price-first stops may add up to this many minutes over the fastest plan. 0 = no limit. */
  cheapestMaxExtraMinutes: number;
  operatingCostPerMile: number;
  skipDealers: boolean;
  preferBiggerSites: boolean;
  networks: string[];
  maxPricePerKWh: number;
  minKW: number;
  /** Gives up rather than go past the charger limits. Used to look for another road that keeps to them. */
  strict?: boolean;
  teslaMember: boolean;
  useWeather: boolean;
  speedFactor: number;
  maxSpeedKmh: number;
  /** Manual or learned multiplier on energy use. */
  correction: number;
  departureMinuteOfDay?: number;
}

export interface CheaperPick { netSavings: number; extraKm: number; extraMinutes: number }

export type Caution = { kind: 'filters' | 'limits' | 'pick' | 'corridor' | 'dealer' | 'full' | 'tesla'; text: string };

/** A charger the driver picked that the trip can't use. */
export interface Missed { id: number; name: string; teslaOnly?: boolean }

export interface TripResult {
  fastest: TripPlan;
  /** Set when a price-first plan with other stops saves money after paying for its extra miles. */
  cheapest?: TripPlan;
  pick?: CheaperPick;
  cautions: Caution[];
  /** Usable chargers near the route, for the map. */
  nearby: Charger[];
  /** Set when the speed asked for left no way through: the choice this plan settled for, 0 for any speed. */
  usedKW?: number;
  /** Chargers the driver picked that this road can't stop at. */
  missed: Missed[];
}

const clean = (s?: string | null) => s?.trim() || undefined;

const CAR_BRANDS = /\b(chevrolet|chevy|ford|gmc|buick|cadillac|nissan|hyundai|kia|toyota|honda|volkswagen|vw|bmw|audi|porsche|volvo|subaru|mazda|lexus|jeep|chrysler|dodge|mitsubishi|infiniti|acura|genesis|lincoln|auto ?group|automotive|motors|autoplex|dealership)\b/i;
/** The feed misses some dealers. A small site on a slower network with a car brand in its name is almost always one. */
export const soundsLikeDealer = (name: string, network: string, stalls: number) => stalls <= 6 && CAR_BRANDS.test(name) && !/tesla|electrify|evgo|ionna|rivian|mercedes|walmart/i.test(network);

/** Reads the feed once into the fields the planner needs. */
export function buildStations(feed: FeedStation[], teslaMember: boolean): Station[] {
  const out: Station[] = [];
  for (const f of feed) {
    const id = feedStationId(f);
    if (id == null || !Number.isFinite(f.lat) || !Number.isFinite(f.lon)) continue;
    const network = f.network ?? 'Independent';
    const known = f.max_kw != null && f.max_kw > 0, plugs = parsePlugs(f.connectors ?? []);
    out.push({
      id, network, name: clean(f.name) ?? network, address: clean(f.address) ?? '', city: clean(f.city) ?? '', state: clean(f.state) ?? '',
      lat: f.lat!, lon: f.lon!, stalls: Math.max(1, f.dc_ports ?? 1), kw: known ? f.max_kw! : networkPowerKW(network), kwIsGuess: !known,
      plugs, openToOthers: isTeslaSite(network) ? openToOthers(f, plugs) : f.open_to_non_tesla ?? null, dealer: f.facility_type === 'CAR_DEALER' || soundsLikeDealer(f.name ?? '', network, f.dc_ports ?? 1),
      hours: clean(f.hours), price: feedPrice(f, network, teslaMember) ?? estimatePrice(network, teslaMember),
    });
  }
  return out;
}

export const KNOWN_NETWORKS = ['Electrify America', 'EVgo', 'IONNA', 'ChargePoint', 'Tesla', 'Rivian', 'Mercedes-Benz', 'Walmart', 'Francis Energy', 'Shell Recharge', 'bp pulse', 'Circle K'];
const inNetworks = (network: string, allowed: string[]) => !allowed.length || allowed.some((a) => network.toLowerCase().includes(a.toLowerCase()));

/** Inside the driver's networks and price. */
export const withinLimits = (c: Station, o: Pick<TripOptions, 'networks' | 'maxPricePerKWh'>) => inNetworks(c.network, o.networks) && (!o.maxPricePerKWh || comparePrice(c) <= o.maxPricePerKWh);

/** Could this car charge there, whatever the trip's filters say? */
export const carCanUse = (s: Station, v: VehicleProfile) => plugFits(s.plugs, v.port, v.adapters) && teslaSiteOpen(s, isTeslaCar(v)) !== 'no';

/** Tesla's own cars pay the member price without a membership. */
export const paysTeslaRate = (o: { vehicle: Pick<VehicleProfile, 'id'>; teslaMember: boolean }) => o.teslaMember || isTeslaCar(o.vehicle);

export const energyModel = (o: TripOptions) => new EnergyModel(o.vehicle, {
  correction: o.correction, drivetrainEfficiency: 0.9, regenEfficiency: 0.65, useWeather: o.useWeather, speedFactor: o.speedFactor, referenceSpeedKmh: 100, maxSpeedKmh: o.maxSpeedKmh,
});

export const stopPenaltyMinutes = (bias: number) => (1 - Math.min(Math.max(bias, 0), 1)) * 45;

const NEAR_KM = 3.2;
const FAR_KM = 10 * KM_PER_MILE;
const MIN_SAVINGS = 1;

/** Money saved by `b` over `a`, after the extra miles and any difference in battery left at the end. */
export function compare(a: TripPlan, b: TripPlan, o: Pick<TripOptions, 'vehicle' | 'operatingCostPerMile'>): CheaperPick | undefined {
  if (a.stops.map((s) => s.charger.id).join() === b.stops.map((s) => s.charger.id).join()) return undefined;
  const kWh = b.stops.reduce((x, s) => x + s.energyKWh, 0);
  const rate = kWh > 0 ? b.totalCost / kWh : 0.52;
  const left = ((b.arrivalSoC - a.arrivalSoC) / 100) * o.vehicle.usableKWh * rate;
  const extraKm = b.detourKm - a.detourKm;
  return { netSavings: a.totalCost - b.totalCost + left - (Math.max(extraKm, 0) / KM_PER_MILE) * o.operatingCostPerMile, extraKm, extraMinutes: b.totalMinutes - a.totalMinutes };
}

export interface TripRequest {
  route: DrivingRoute;
  waypoints: PlanWaypoint[];
  pinned: PinnedCharger[];
  avoided: number[];
  options: TripOptions;
  /** Clock difference from the start along the route, minutes, as [km, minutes] steps. */
  clockShift?: [number, number][];
}

/** What to watch out for in one plan's stops. */
export function planCautions(p: TripPlan, o: Pick<TripOptions, 'skipDealers' | 'maxChargeSoC' | 'vehicle'>): Caution[] {
  const own = p.stops.filter((x) => !x.pinned), out: Caution[] = [];
  const dealers = own.filter((x) => x.charger.dealer).length;
  const off = Math.max(0, ...own.map((x) => x.charger.detourKm)) * 1.25;
  if (off > 6.5) out.push({ kind: 'corridor', text: `One stop is about ${Math.round(off / KM_PER_MILE)} miles off your road. The way there and back is counted.` });
  if (o.skipDealers && dealers) out.push({ kind: 'dealer', text: dealers === 1 ? 'One stop is at a car dealer, because nothing else fits there. Call to check it’s open to visitors.' : `${dealers} stops are at car dealers, because nothing else fits there. Call to check they’re open to visitors.` });
  if (own.some((x) => x.departSoC > o.maxChargeSoC + 0.5)) out.push({ kind: 'full', text: `Chargers are far apart here, so it charges past your ${Math.round(o.maxChargeSoC)}% limit.` });
  const unsure = p.stops.filter((x) => teslaSiteOpen(x.charger, isTeslaCar(o.vehicle)) === 'unconfirmed').length;
  if (unsure) out.push({ kind: 'tesla', text: `${unsure === 1 ? 'One Tesla site here isn’t' : `${unsure} Tesla sites here aren’t`} confirmed for other cars. Most this fast are, but look in Tesla’s app before you count on ${unsure === 1 ? 'it' : 'them'}.` });
  return out;
}

/** Service plazas sit on one side of a turnpike and their name says which, like "Westbound" or "(NB)". */
export function wayOf(name: string): [north: number, east: number] | undefined {
  const m = /\b(north|south|east|west)bound\b|\((n|s|e|w)b\)/i.exec(name);
  const k = (m?.[1] ?? m?.[2])?.[0].toLowerCase();
  return k ? ({ n: [1, 0], s: [-1, 0], e: [0, 1], w: [0, -1] } as Record<string, [number, number]>)[k] : undefined;
}
/** Above zero when the road goes that way over the 50 km around this spot. Curves near the plaza don't count. */
function heads(route: DrivingRoute, km: number, [north, east]: [number, number]): number {
  const at = (x: number) => route.points.find((p) => p.km >= x) ?? route.points[route.points.length - 1];
  const a = at(Math.max(0, km - 25)), b = at(km + 25);
  return (b.lat - a.lat) * north + (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180) * east;
}

/** Plans one route. A charger the driver picked that can't be fitted in is left out, and the result says which. */
export function planTrip(req: TripRequest, stations: Station[]): TripResult {
  const name = (id: number) => ({ id, name: stations.find((s) => s.id === id)?.name ?? 'the charger you picked' });
  try { return planOnce(req, stations); } catch (e) {
    if (!(e instanceof UnreachableError) || !req.pinned.length) throw e;
    const tries = req.pinned.length > 1 ? [...req.pinned.map((p) => [p]), req.pinned] : [req.pinned];
    for (const out of tries) {
      try { const r = planOnce({ ...req, pinned: req.pinned.filter((p) => !out.includes(p)) }, stations); return { ...r, missed: [...r.missed, ...out.map((p) => name(p.id))] }; } catch (x) { if (!(x instanceof UnreachableError)) throw x; }
    }
    throw e;
  }
}

/** Both ways, fastest and cheapest, loosening the limits in a sensible order when nothing fits. */
function planOnce(req: TripRequest, stations: Station[]): TripResult {
  const { route, options: o } = req;
  const v = o.vehicle;
  const locator = new RouteLocator(route.points, FAR_KM);
  const pins = new Map(req.pinned.map((p) => [p.id, p]));
  const avoided = new Set(req.avoided);
  const all: Charger[] = [];
  for (const s of stations) {
    const way = wayOf(s.name);
    const by = locator.passes(s.lat, s.lon).filter((p) => !way || pins.has(s.id) || heads(route, p.routeKm, way) >= 0);
    if (!by.length || teslaSiteOpen(s, isTeslaCar(v)) === 'no' || !(pins.has(s.id) || (carCanUse(s, v) && !avoided.has(s.id)))) continue;
    const main = by.reduce((b, p) => (p.offRouteKm < b.offRouteKm - 0.2 ? p : b));
    for (const p of by) all.push({ ...s, routeKm: p.routeKm, detourKm: p.offRouteKm, again: p !== main || undefined });
  }
  const allowed = (min: number, dealers = !o.skipDealers) => all.filter((c) => pins.has(c.id) || (withinLimits(c, o) && fastEnough(c, min) && (dealers || !c.dealer)));
  const filtered = allowed(o.minKW);
  const near = (list: Charger[]) => list.filter((c) => c.detourKm <= NEAR_KM || pins.has(c.id));

  const base: PlannerInput = {
    route, chargers: near(filtered), model: energyModel(o), startSoC: o.startSoC, targetArrivalSoC: o.targetArrivalSoC, minChargerArrivalSoC: o.minChargerArrivalSoC,
    valueOfTimePerHour: 60, stopPenaltyMinutes: stopPenaltyMinutes(o.stopsBias), maxChargeSoC: o.maxChargeSoC, departureMinuteOfDay: o.departureMinuteOfDay,
    waypoints: req.waypoints, pinned: req.pinned.filter((p) => all.some((c) => c.id === p.id)), preferBiggerSites: o.preferBiggerSites, dealerPenaltyMinutes: o.skipDealers ? 40 : 0,
    clockShiftAt: req.clockShift?.length ? (km) => { let m = 0; for (const [k, d] of req.clockShift!) if (k <= km) m = d; return m; } : undefined,
  };

  // Each step gives up a little more, least harmful first. Battery margins go last, and the caller decides those.
  type Step = { input: Partial<PlannerInput>; loose?: boolean; kw?: number; price?: boolean };
  const steps: Step[] = [{ input: {} }];
  let most = -1;
  const add = (chargers: Charger[], extra: Omit<Step, 'input'> = {}) => {
    if (chargers.length <= most) return;
    most = chargers.length;
    steps.push({ input: { chargers }, ...extra });
    if (o.maxChargeSoC < 100) steps.push({ input: { chargers, maxChargeSoC: 100 }, ...extra });
  };
  add(filtered);
  add(allowed(o.minKW, true));
  if (!o.strict) {
    // The price goes before the speed does.
    const networks = (min: number) => all.filter((c) => pins.has(c.id) || (inNetworks(c.network, o.networks) && fastEnough(c, min)));
    if (o.maxPricePerKWh) add(networks(o.minKW), { price: true });
    // Slower chargers come one choice at a time, so the trip stays as close as it can to the speed asked for.
    let had = filtered.length;
    for (const kw of SPEEDS.filter((x) => x < o.minKW).reverse()) { const list = allowed(kw); most = had; add(list, { kw }); add(allowed(kw, true), { kw }); had = list.length; }
    if (o.maxPricePerKWh && o.minKW) { most = -1; add(networks(0), { price: true, kw: 0 }); }
    // The networks go last, with the speed kept first.
    most = networks(o.minKW).length;
    if (o.minKW) add(all.filter((c) => pins.has(c.id) || fastEnough(c, o.minKW)), { loose: true });
    most = networks(0).length;
    add(all, { loose: true, kw: o.minKW ? 0 : undefined });
  }
  let first: unknown, fastest: TripPlan | undefined, used: PlannerInput = base, loose = false, usedKW: number | undefined, price = false;
  for (const s of steps) {
    try { used = { ...base, ...s.input }; fastest = plan(used); loose = !!s.loose; usedKW = s.kw; price = !!s.price; break; } catch (e) { if (!(e instanceof UnreachableError)) throw e; first ??= e; }
  }
  if (!fastest) throw first;

  const cautions: Caution[] = [];
  if (loose) cautions.push({ kind: 'filters', text: 'Your charger filters left no way through, so this trip ignores some of them.' });
  if (price) cautions.push({ kind: 'limits', text: usedKW === 0 ? 'No trip fits both your price and speed limits, so this one uses neither.' : 'No trip works under your price limit, so this one goes over it.' });
  const onRoad = new Set(all.map((c) => c.id)), missed = req.pinned.filter((p) => !onRoad.has(p.id)).flatMap((p) => { const s = stations.find((x) => x.id === p.id); return s ? [{ id: s.id, name: s.name, teslaOnly: teslaSiteOpen(s, isTeslaCar(v)) === 'no' || undefined }] : []; });
  const result: TripResult = { fastest, cautions, nearby: all, usedKW, missed };
  const chargers = used.chargers === base.chargers ? filtered : used.chargers;
  // Money first: about free time at first, then more value on time until the extra minutes fit the limit.
  for (const vot of [1, 4, 8, 14, 22, 32, 45]) {
    let c: TripPlan;
    try { c = plan({ ...used, chargers, valueOfTimePerHour: vot, detourCostPerKm: o.operatingCostPerMile / KM_PER_MILE, pruneByPrice: true }); } catch { break; }
    const p = compare(fastest, c, o);
    if (!p || p.netSavings < MIN_SAVINGS) break;
    // Cheaper and no slower with no more stops: that one is simply the plan.
    if (c.totalMinutes <= fastest.totalMinutes && c.stops.length <= fastest.stops.length) { result.fastest = c; result.cheapest = undefined; result.pick = undefined; break; }
    if (!o.cheapestMaxExtraMinutes || p.extraMinutes <= o.cheapestMaxExtraMinutes) { result.cheapest = c; result.pick = p; break; }
  }
  return result;
}

/**
 * Finds a way between two places when the direct road has no usable chargers: the quickest chain of chargers in straight
 * lines, stretched by a typical road factor. The caller routes through the ones it returns. `known` holds real road km
 * for hops already driven that way, keyed by `hopKey`, since mountain roads run far longer than the factor.
 */
export function chargerChain(from: LatLon, to: LatLon, stations: Station[], o: TripOptions, avoided: number[] = [], known: Record<string, number> = {}, margin = 1): Station[] | undefined {
  const ROAD = 1.22;
  const model = energyModel(o);
  const kWhPerKm = (model.whPerKm(115) / 1000) * 1.08;
  const usable = o.vehicle.usableKWh;
  const direct = distanceKm(from, to);
  const skip = new Set(avoided);
  const cells = new Map<string, Station>();
  for (const s of stations) {
    if (skip.has(s.id) || !carCanUse(s, o.vehicle) || (o.skipDealers && s.dealer) || s.kw < 40 || !fastEnough(s, o.minKW) || (o.strict && !withinLimits(s, o))) continue;
    if (distanceKm(from, s) + distanceKm(s, to) > direct * 1.7 + 60) continue;
    const k = `${Math.floor(s.lat / 0.2)}:${Math.floor(s.lon / 0.25)}`;
    const e = cells.get(k);
    if (!e || s.kw * Math.min(s.stalls, 4) > e.kw * Math.min(e.stalls, 4)) cells.set(k, s);
  }
  const nodes: LatLon[] = [from, ...cells.values(), to];
  const list = [...cells.values()];
  const end = nodes.length - 1;
  const rangeKm = (pct: number) => (((pct / 100) * usable) / kWhPerKm) * margin;
  const id = (k: number) => (k === 0 ? 0 : k === end ? -1 : list[k - 1].id);
  const first = rangeKm(o.startSoC - o.minChargerArrivalSoC), hop = rangeKm(Math.max(o.maxChargeSoC, 95) - o.minChargerArrivalSoC), lastHop = rangeKm(Math.max(o.maxChargeSoC, 95) - o.targetArrivalSoC);
  const cost = new Float64Array(nodes.length).fill(Infinity), prev = new Int32Array(nodes.length).fill(-1), done = new Uint8Array(nodes.length);
  cost[0] = 0;
  for (;;) {
    let i = -1;
    for (let k = 0; k < nodes.length; k++) if (!done[k] && cost[k] < Infinity && (i < 0 || cost[k] < cost[i])) i = k;
    if (i < 0) return undefined;
    if (i === end) break;
    done[i] = 1;
    for (let k = 1; k < nodes.length; k++) {
      if (done[k]) continue;
      if (Math.abs(nodes[k].lat - nodes[i].lat) > 6) continue;
      const flat = distanceKm(nodes[i], nodes[k]);
      if (flat > hop) continue;
      const d = known[hopKey(id(i), id(k))] ?? flat * ROAD;
      const max = i === 0 ? (k === end ? rangeKm(o.startSoC - o.targetArrivalSoC) : first) : k === end ? lastHop : hop;
      if (d > max) continue;
      const charging = k === end ? 0 : 8 + ((d * kWhPerKm) / Math.min(list[k - 1].kw, o.vehicle.maxChargeKW * 0.7)) * 60;
      const c = cost[i] + (d / 100) * 60 + charging;
      if (c < cost[k]) { cost[k] = c; prev[k] = i; }
    }
  }
  const chain: Station[] = [];
  for (let k = prev[end]; k > 0; k = prev[k]) chain.unshift(list[k - 1]);
  return chain;
}

/** Names a hop between two chargers by id. The start is 0 and the end is -1. */
export const hopKey = (a: number, b: number) => `${a}>${b}`;

export { isTeslaSite, totalKm };
