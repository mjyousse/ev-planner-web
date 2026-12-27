import list from '../data/cars.json';
import type { Plug } from './plugs';
import { BUILT_INS, type CurvePoint, type VehicleProfile } from './vehicles';

/** One version of a car as the shared list has it. What each field means and where it comes from is in ev-planner/shared/car-list.md. */
export interface Car {
  id: string; year: number; make: string; model: string; version: string;
  /** Combined, city and highway MPGe. */
  mpge: (number | null)[];
  hwyEst?: boolean; rangeMi?: number; src: string;
  refWhKm: number; usableKWh: number; grossKWh: number; kg: number; cdA: number; kw: number; curve: string; port: string; tesla: boolean; teslaCapKW?: number;
}

export const CARS = list.cars as Car[];
const CURVES = list.curves as unknown as Record<string, [number, number][]>;
const byId = new Map(CARS.map((c) => [c.id, c]));

const curveOf = (c: Car): CurvePoint[] => CURVES[c.curve].map(([soc, share]) => ({ soc, kw: Math.round(c.kw * share) }));

export const profileOf = (c: Car): VehicleProfile => ({
  id: c.id, name: `${c.make} ${c.model}`, trim: [c.version, c.year].filter(Boolean).join(' · '), usableKWh: c.usableKWh, referenceWhPerKm: c.refWhKm, curbMassKg: c.kg, extraWeightKg: 0,
  maxChargeKW: c.kw, curve: curveOf(c), acceptsTesla: c.tesla, cdA: c.cdA, builtIn: true, grossKWh: c.grossKWh, port: c.port as Plug, adapters: [], teslaCapKW: c.teslaCapKW,
});

/** The entry in the list, or undefined for one of the cars from before it. */
export const listed = (id: string) => byId.get(id);

/** Any car this site knows: the list, and the ones saved before there was a list, which have no year. */
export function carById(id: string): VehicleProfile | undefined {
  const c = byId.get(id);
  return c ? profileOf(c) : BUILT_INS.find((b) => b.id === id);
}

const words = (c: Car) => `${c.year} ${c.make} ${c.model} ${c.version} ${c.model.replace(/[^a-z0-9]/gi, '')}`.toLowerCase();
const text = new Map<string, string>();

/** Cars that have every word typed, in any order: newest first, and the ones whose model starts with a word before the rest. */
export function findCars(typed: string): Car[] {
  const q = typed.toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (!q.length) return [];
  const has = (c: Car) => { let t = text.get(c.id); if (!t) text.set(c.id, (t = words(c))); return q.every((w) => t!.includes(w)); };
  const close = (c: Car) => (c.model.toLowerCase().split(' ').concat(c.make.toLowerCase()).some((m) => q.includes(m)) ? 0 : 1);
  return CARS.filter(has).sort((a, b) => close(a) - close(b) || b.year - a.year);
}

/** The next list to choose from: makes, then models, then years, then versions. A step with one choice is skipped. */
export function nextStep(path: string[]): { step: 'make' | 'model' | 'year' | 'version'; choices: string[]; cars: Car[]; path: string[] } {
  const steps = ['make', 'model', 'year'] as const;
  const p = [...path];
  for (;;) {
    const cars = CARS.filter((c) => p.every((x, i) => String(c[steps[i]]) === x));
    if (p.length === 3) return { step: 'version', choices: [], cars, path: p };
    const step = steps[p.length], choices = [...new Set(cars.map((c) => String(c[step])))];
    if (choices.length > 1) return { step, choices: step === 'year' ? choices.sort((a, b) => +b - +a) : choices, cars, path: p };
    p.push(choices[0]);
  }
}
