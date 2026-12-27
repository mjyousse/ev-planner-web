import { EnergyModel, RouteEnergy } from './energy';
import { totalKm, type DrivingRoute } from './geo';
import { smooth } from './slopes';

/** The most time the efficient road may add to the fastest one: a fifth, or ten minutes on a short trip. */
export const longest = (fastestMinutes: number) => Math.max(fastestMinutes * 1.2, fastestMinutes + 10);
/** Under this the difference is smaller than the estimate's own error, so the fastest road stays. */
const WORTH_IT = 0.03;

/**
 * What a road costs an EV, in kWh, from its hills, its speed limits, wind, temperature, the car's weight and the detours
 * to its chargers. The phone apps also count traffic, lights and stop signs, which the free road service doesn't know.
 */
export function scoreKWh(model: EnergyModel, route: DrivingRoute, detourKm = 0): number {
  if (route.points.length < 2) return 0;
  const h = smooth(route.points), km = totalKm(route);
  return new RouteEnergy({ ...route, points: route.points.map((p, i) => ({ ...p, elevationM: h[i] })) }, model).kWh(0, km) * (1 + Math.max(0, detourKm) / Math.max(km, 1));
}

export interface RoadScore { minutes: number; kWh: number; hills: boolean }
/** Which road to take, given the one Fastest would. */
export function pickEfficient(roads: RoadScore[], fastest: number): number {
  const base = roads[fastest];
  // A road whose heights didn't load would look flat, so it's only compared with others like it.
  const fair = roads.map((r, i) => ({ ...r, i })).filter((r) => r.hills === base.hills && r.minutes <= longest(base.minutes));
  const least = Math.min(...fair.map((r) => r.kWh));
  if (least > base.kWh * (1 - WORTH_IT)) return fastest;
  return fair.filter((r) => r.kWh <= least * 1.01).reduce((a, b) => (b.minutes < a.minutes ? b : a)).i;
}

export const ALREADY = 'The fastest road is also the one that uses the least energy.';
/** Why this road, against the fastest one. `share` is how many more miles, as a part of the fastest road's. */
export function whyEfficient(d: { saves: number; minutes: number; climbM: number; kmh: number; share: number }, duration: (m: number) => string): string {
  const traits = [d.share <= -0.03 && 'shorter', d.climbM <= -30 && 'flatter', d.kmh <= -5 && 'slower'].filter(Boolean);
  const time = d.minutes >= 1.5 ? ` and takes ${duration(d.minutes)} longer` : d.minutes <= -1.5 ? ` and takes ${duration(-d.minutes)} less` : ' in about the same time';
  return `Uses ${Math.max(1, Math.round(d.saves))}% less energy than the fastest road${time}.${traits.length ? ` It’s ${traits.length > 1 ? `${traits.slice(0, -1).join(', ')} and ` : ''}${traits.at(-1)}.` : ''}`;
}
