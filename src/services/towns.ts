import { fastDistanceKm, type LatLon } from '../engine/geo';
import type { Place } from './net';
import { STATES } from './states';

/** Every US town of a thousand people or more, from GeoNames. People are filled in only for the bigger ones. */
export type Town = [name: string, state: string, lat: number, lon: number, people: number];

const FULL = Object.fromEntries(STATES.map(([name, letters]) => [letters, name]));
export const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f'’.]/g, '').toLowerCase().replace(/\bsaint\b/g, 'st').replace(/\bmount\b/g, 'mt').replace(/\bfort\b/g, 'ft').split(/[^a-z0-9]+/).filter(Boolean);
export const townPlace = ([name, state, lat, lon]: Town): Place => ({ name, detail: FULL[state] ?? state, lat, lon });

/** One letter wrong, missing, extra or swapped. */
export function nearly(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y || x === y.slice(1) || x.slice(1) === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

export class TownList {
  private words: string[][];
  constructor(private towns: Town[]) { this.words = towns.map((t) => plain(t[0])); }

  /** Towns that start with what was typed, a state name or its letters allowed after. Big and close ones first. */
  find(q: string, near?: LatLon, max = 7): Town[] {
    const typed = plain(q);
    if (!typed.length) return [];
    for (const loose of [false, true]) {
      const out: [score: number, t: Town][] = [];
      this.towns.forEach((t, i) => {
        const w = this.words[i];
        let k = 0;
        while (k < w.length && k < typed.length && (w[k] === typed[k] || (k === typed.length - 1 && w[k].startsWith(typed[k])) || (loose && typed[k].length > 3 && nearly(w[k], typed[k])))) k++;
        if (!k || (k < typed.length && k < w.length)) return;
        const rest = typed.slice(k).filter((x) => !/^\d{5}$/.test(x) && x !== 'usa' && x !== 'us'), state = plain(FULL[t[1]] ?? '');
        if (rest.length && !(rest.length === 1 && rest[0] === t[1].toLowerCase()) && !rest.every((r, n) => (state[n] ?? '').startsWith(r))) return;
        const far = near ? fastDistanceKm(near.lat, near.lon, t[2], t[3]) : 2000;
        out.push([Math.log10(t[4] + 1500) * 2 - Math.log10(far + 30) + (k === w.length && w[k - 1] === typed[k - 1] ? 2 : 0), t]);
      });
      if (out.length) return out.sort((a, b) => b[0] - a[0]).slice(0, max).map((x) => x[1]);
    }
    return [];
  }

  /** The town a street address ends with, if it names one: "…, Austin, TX 78701" or "… Austin". */
  endOf(q: string): { street: string; towns: Town[] } | undefined {
    const comma = q.indexOf(',');
    if (comma > 0) { const towns = this.find(q.slice(comma + 1), undefined, 4); return towns.length ? { street: q.slice(0, comma), towns } : undefined; }
    const parts = q.trim().split(/\s+/);
    for (let n = Math.min(5, parts.length - 2); n >= 1; n--) {
      const tail = parts.slice(-n).join(' '), whole = plain(tail);
      const towns = this.find(tail, undefined, 4).filter((t) => { const w = plain(t[0]); return w.every((x, i) => x === whole[i]); });
      if (towns.length) return { street: parts.slice(0, -n).join(' '), towns };
    }
    return undefined;
  }

  /** The nearest towns, and the biggest one within half an hour. */
  around(p: LatLon): Town[] {
    const d = this.towns.map((t) => [fastDistanceKm(p.lat, p.lon, t[2], t[3]), t] as const).filter((x) => x[0] < 45).sort((a, b) => a[0] - b[0]);
    const big = [...d].sort((a, b) => b[1][4] - a[1][4])[0];
    return [...new Set([...(big ? [big[1]] : []), ...d.slice(0, 2).map((x) => x[1])])];
  }

  nearest(p: LatLon): { t: Town; km: number } | undefined {
    let best: { t: Town; km: number } | undefined;
    for (const t of this.towns) { const km = fastDistanceKm(p.lat, p.lon, t[2], t[3]); if (!best || km < best.km) best = { t, km }; }
    return best;
  }
}

let list: Promise<TownList> | undefined;
/** Loaded the first time someone searches, then kept by the browser. */
export function liveTowns(): Promise<TownList> {
  list ??= fetch('towns.json').then(async (r) => { if (!r.ok) throw new Error(String(r.status)); return new TownList(await r.json()); });
  list.catch(() => { list = undefined; });
  return list;
}
