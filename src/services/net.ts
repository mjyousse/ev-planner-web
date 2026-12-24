import type { LatLon } from '../engine/geo';

export interface Place extends LatLon { name: string; detail: string }

/** One stretch of road between two places the driver chose. */
export interface Leg {
  coords: [lon: number, lat: number][];
  km: number;
  seconds: number;
  /** Likely speed limit for each piece of `coords`, km/h. */
  limits?: number[];
  road: string;
}

export interface Avoid { tolls: boolean; highways: boolean; ferries: boolean }

/** Everything the planner asks the outside world. The preview swaps in one that works without a network. */
export interface Services {
  /** The road through every point in order, one leg per gap. With two points and `alternatives`, other ways too. */
  route(points: LatLon[], o: { avoid: Avoid; alternatives: boolean; quick: boolean; signal?: AbortSignal }): Promise<Leg[][]>;
  search(q: string, near: LatLon | undefined, signal: AbortSignal): Promise<Place[]>;
  nameOf(p: LatLon): Promise<Place>;
  elevation?(points: LatLon[]): Promise<number[] | undefined>;
  weather?(points: LatLon[], days: number): Promise<(HourlyWeather | undefined)[]>;
  /** Toll roads along a road that is already chosen, with their names. No free source has the prices. */
  tolls?(coords: [number, number][], signal?: AbortSignal): Promise<TollRoad[]>;
  amenities?(p: LatLon): Promise<string[]>;
}

export interface TollRoad { name: string; km: number; pieces: [number, number][][] }

export interface HourlyWeather { start: number; tempC: number[]; windMs: number[]; windFrom: number[]; zone?: string; offsetSeconds?: number }

export class RouteError extends Error {}

/** Public servers ask for at most one request a second, so requests wait their turn. */
export class Turnstile {
  private next = 0;
  constructor(private gapMs: number) {}
  async pass(signal?: AbortSignal) {
    const now = Date.now();
    const at = Math.max(now, this.next);
    this.next = at + this.gapMs;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
    signal?.throwIfAborted();
  }
}
