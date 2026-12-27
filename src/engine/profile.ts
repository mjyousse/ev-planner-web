import { RouteEnergy, type EnergyModel } from './energy';
import { totalKm, type DrivingRoute } from './geo';
import { heights, hillsOf, smooth, type SlopePiece } from './slopes';

/** A road seen from the side: how high it runs, and how much energy each stretch of it takes. */
export interface Profile {
  km: number;
  /** Heights along the road, m. Empty when they didn't load. */
  high: [km: number, m: number][];
  hills: SlopePiece[];
  /** Energy for each stretch, Wh/km. Below zero where the car gets some back. */
  use: { from: number; to: number; whPerKm: number }[];
}
/** What every road is drawn to, so they can be compared: the longest one, the lowest and highest ground, the most energy. */
export interface Scale { km: number; low: number; high: number; use: number; back: number }

/** Less than this between the lowest and highest ground still fills the picture this far, so flat country looks flat. */
const LEAST_RISE_M = 250;

export function profileOf(route: DrivingRoute, model: EnergyModel, step: number): Profile {
  const km = totalKm(route), h = smooth(route.points), at = heights(route), n = Math.max(1, Math.round(km / step));
  const energy = new RouteEnergy({ ...route, points: route.points.map((p, i) => ({ ...p, elevationM: h[i] })) }, model);
  const fine = Math.max(2, Math.round((km / step) * 4));
  return {
    km, hills: hillsOf(route)?.far ?? [],
    high: route.hasElevation ? Array.from({ length: fine + 1 }, (_, i): [number, number] => [(km * i) / fine, at((km * i) / fine)]) : [],
    use: Array.from({ length: n }, (_, i) => { const from = (km * i) / n, to = (km * (i + 1)) / n; return { from, to, whPerKm: (energy.kWh(from, to) / (to - from)) * 1000 }; }),
  };
}

/** How long each stretch is, for roads up to this long: about 80 to the longest one, and never so short that it's noise. */
export const stretch = (longestKm: number) => Math.max(1.5, longestKm / 80);

export function scaleOf(list: Profile[]): Scale {
  const ground = list.flatMap((p) => p.high.map((x) => x[1])), use = list.flatMap((p) => p.use.map((x) => x.whPerKm));
  const low = ground.length ? ground.reduce((a, b) => Math.min(a, b)) : 0, high = ground.length ? ground.reduce((a, b) => Math.max(a, b)) : 0;
  return { km: Math.max(...list.map((p) => p.km), 1), low, high: Math.max(high, low + LEAST_RISE_M), use: use.reduce((a, b) => Math.max(a, b), 1), back: Math.max(0, -use.reduce((a, b) => Math.min(a, b), 0)) };
}

/** What the road is like at one spot. */
export function spotOn(p: Profile, km: number): { heightM?: number; grade: number; whPerKm: number } {
  const i = Math.min(Math.max(Math.round((km / p.km) * (p.high.length - 1)), 0), p.high.length - 1), a = p.high[Math.max(0, i - 1)], b = p.high[Math.min(i + 1, p.high.length - 1)];
  return { heightM: p.high[i]?.[1], grade: a && b && b[0] > a[0] ? (b[1] - a[1]) / ((b[0] - a[0]) * 10) : 0, whPerKm: (p.use.find((u) => km <= u.to) ?? p.use[p.use.length - 1]).whPerKm };
}
