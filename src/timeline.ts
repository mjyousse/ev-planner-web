import { chargeMinutes, coldChargeFactor } from './engine/charge';
import { RouteEnergy } from './engine/energy';
import type { PlannedStop, TripPlan } from './engine/planner';
import { isTeslaSite } from './engine/pricing';
import { energyModel, type TripOptions } from './engine/trip';
import type { Road } from './session';
import type { TripPoint } from './store';

/** One stretch of the day: driving, charging, or staying somewhere. Minutes count from when you leave. */
export interface Block {
  kind: 'drive' | 'charge' | 'stay';
  from: number;
  to: number;
  km0: number;
  km1: number;
  socFrom: number;
  socTo: number;
  /** Charging stop number, from 0. */
  stop?: number;
  /** Which of the driver's places this is, for stays and for a drive that ends at one. */
  point?: number;
}

/** Battery at a spot on the road. `after` reads the side after charging there. */
export function socAt(soc: TripPlan['soc'], km: number, after = false): number {
  if (!soc.length) return 0;
  let i = 0;
  while (i < soc.length - 1 && (after ? soc[i + 1][0] <= km + 1e-6 : soc[i + 1][0] < km - 1e-6)) i++;
  const a = soc[i], b = soc[Math.min(i + 1, soc.length - 1)];
  if (b[0] <= a[0]) return after ? b[1] : a[1];
  return a[1] + (b[1] - a[1]) * Math.min(Math.max((km - a[0]) / (b[0] - a[0]), 0), 1);
}

/** Lays the trip out on the clock: every drive, charge and stay in the order they happen. */
export function timeline(road: Road, plan: TripPlan, points: TripPoint[], o: TripOptions): Block[] {
  const energy = new RouteEnergy(road.route, energyModel(o));
  const perStop = plan.stops.length ? plan.overheadMinutes / plan.stops.length : 0;
  interface Mark { km: number; stop?: number; point?: number }
  const marks = ([
    ...points.slice(1).map((_, i) => ({ km: road.pointKm[i + 1], point: i + 1 })),
    ...plan.stops.map((s, i) => ({ km: s.routeKm, stop: i })),
  ] as Mark[]).sort((a, b) => a.km - b.km || (a.point === points.length - 1 ? 1 : b.point === points.length - 1 ? -1 : 0));
  const out: Block[] = [];
  let km = 0, t = 0, charger = 0;
  for (const m of marks) {
    const next = plan.stops[charger];
    // The way off the road to a charger and back belongs to the drive around it.
    const legKm0 = charger ? plan.stops[charger - 1].routeKm : 0, legKm1 = next?.routeKm ?? road.km;
    const legMinutes = next ? next.driveMinutesFromPrevious : plan.finalLegMinutes;
    const plain = energy.minutes(legKm0, legKm1);
    const drive = energy.minutes(km, m.km) * (plain > 0.1 ? legMinutes / plain : 1);
    const s = m.stop != null ? plan.stops[m.stop] : undefined;
    const arrive = s ? s.arriveSoC : m.point === points.length - 1 ? plan.arrivalSoC : socAt(plan.soc, m.km);
    out.push({ kind: 'drive', from: t, to: t + drive, km0: km, km1: m.km, socFrom: out.at(-1)?.socTo ?? o.startSoC, socTo: arrive, point: m.point, stop: m.stop });
    t += drive; km = m.km;
    if (s) {
      out.push({ kind: 'charge', from: t, to: t + s.chargeMinutes + perStop, km0: km, km1: km, socFrom: s.arriveSoC, socTo: s.departSoC, stop: m.stop });
      t += s.chargeMinutes + perStop; charger++;
    } else if (m.point! < points.length - 1) {
      const p = points[m.point!];
      if (p.dwell || p.chargeTo) { out.push({ kind: 'stay', from: t, to: t + p.dwell, km0: km, km1: km, socFrom: arrive, socTo: Math.max(arrive, p.chargeTo ?? 0), point: m.point }); t += p.dwell; }
    }
  }
  return out;
}

export const zoneAt = (zones: Road['zones'], km: number): string | undefined => { let z = zones[0]?.[1]; for (const [k, v] of zones) if (k <= km + 0.01) z = v; return z; };

/** Minutes to charge a planned stop up to `soc`, with the same limits the planner used. */
export function minutesTo(s: PlannedStop, soc: number, o: TripOptions): number {
  const cold = o.useWeather ? coldChargeFactor(s.legWeather?.temperatureC) : 1;
  const cap = isTeslaSite(s.charger.network) ? o.vehicle.teslaCapKW ?? Infinity : Infinity;
  return chargeMinutes(o.vehicle, s.arriveSoC, soc, s.charger.kw, 0.25, cold, cap);
}

/** The battery level that a charge of this many minutes reaches, in whole percent. */
export function socAfter(s: PlannedStop, minutes: number, o: TripOptions): number {
  let soc = Math.min(100, Math.ceil(s.arriveSoC + 2));
  while (soc < 100 && minutesTo(s, soc + 1, o) <= minutes) soc++;
  return soc;
}
