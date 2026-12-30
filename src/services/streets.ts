import { fastDistanceKm, type LatLon } from '../engine/geo';
import type { Place } from './net';
import { LONG, TYPE } from './suffixes';
import { STATES } from './states';
import { nearly, plain } from './towns';

/**
 * Street names as the states and counties that number the houses record them. They're cut into squares of a quarter
 * degree, and only the squares a search needs are loaded. How the files are made is in street-names/README.md.
 */
export interface Street {
  name: string; city: string; state: string; zip: string;
  /** Six numbers a stretch: its lowest and highest house number, then where each of those stands. */
  runs: Float64Array;
}

/** A street's words, worked out once. */
const known = new WeakMap<Street, ReturnType<typeof pieces> & { own: string[]; words: string[] }>();
function parts(s: Street) {
  let k = known.get(s);
  if (!k) { const p = pieces(s.name); known.set(s, (k = { ...p, own: plain(s.name), words: p.core.split(' ') })); }
  return k;
}

const DIRECTION: Record<string, string> = { north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw' };
const SHORT_DIRECTION = new Set(Object.values(DIRECTION));
const direction = (w: string) => DIRECTION[w] ?? (SHORT_DIRECTION.has(w) ? w : undefined);

/** "N Marlow Rd" is "marlow", of type "rd", with "n" ahead of it. */
export function pieces(name: string): { core: string; type: string; turn: string } {
  const w = plain(name);
  let turn = '', type = '';
  if (w.length > 2 && direction(w[0])) turn = direction(w.shift()!)!;
  if (w.length > 1 && direction(w[w.length - 1]) && (w.length > 2 || TYPE[w[0]] === undefined)) turn += direction(w.pop()!)!;
  if (w.length > 1 && TYPE[w[w.length - 1]]) type = TYPE[w.pop()!];
  return { core: w.join(' '), type, turn };
}

/** 6th Street and 6th Avenue are different roads, while a Marlow Road and a Marlow Street are most likely the same one. */
const numbered = (core: string) => /^\d|^(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)$/.test(core);

/** "MARLOW RD" from a list in capitals, written out: "Marlow Road". */
export function written(name: string): string {
  const w = name.split(' '), low = w.map((x) => x.toLowerCase());
  let i = w.length - 1;
  while (i > 1 && direction(low[i])) i--;
  if (i > 0 && LONG[low[i]]) w[i] = LONG[low[i]];
  return w.join(' ').replace(/\bMc([a-z])/g, (_, c) => `Mc${c.toUpperCase()}`);
}

export const digits = (number: string) => parseInt(number.replace(/(\d)-(?=\d)/g, '$1'), 10);

/** One square's file: how long the words are, the words, then the house numbers packed small. */
export function readSquare(file: ArrayBuffer, row: number, col: number): Street[] {
  const words = new DataView(file).getUint32(0, true), b = new Uint8Array(file);
  const { t, z, n, a, b: zips } = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + words))) as { t: string[]; z: string[]; n: string; a: number[]; b: number[] };
  let at = 4 + words;
  const num = () => { let v = 0, s = 1, x; do { x = b[at++]; v += (x & 127) * s; s *= 128; } while (x > 127); return v; };
  const move = () => { const v = num(); return v % 2 ? -(v + 1) / 2 : v / 2; };
  let name = '';
  return n.split('\n').map((said, i): Street => {
    name = said || name;
    const runs = new Float64Array(num() * 6);
    let house = 0, y = 0, x = 0;
    for (let k = 0; k < runs.length; k += 6) {
      const lo = house + num(), hi = lo + num();
      y += move(); x += move();
      runs[k] = lo; runs[k + 1] = hi; runs[k + 2] = row / 4 + y / 5000; runs[k + 3] = col / 4 + x / 5000;
      if (hi > lo) { y += move(); x += move(); }
      runs[k + 4] = row / 4 + y / 5000; runs[k + 5] = col / 4 + x / 5000;
      house = hi;
    }
    const [city, state] = t[a[i]].split('|');
    return { name, city, state, zip: z[zips[i]], runs };
  });
}

/** Where a house stands, if the street has that number. */
export function houseOn(s: Street, house: number): LatLon | undefined {
  const r = s.runs;
  for (let k = 0; k < r.length; k += 6) {
    if (house < r[k] || house > r[k + 1]) continue;
    const f = r[k + 1] > r[k] ? (house - r[k]) / (r[k + 1] - r[k]) : 0;
    return { lat: r[k + 2] + f * (r[k + 4] - r[k + 2]), lon: r[k + 3] + f * (r[k + 5] - r[k + 3]) };
  }
  return undefined;
}
const away = (s: Street, p: LatLon) => {
  let best = Infinity;
  for (let k = 0; k < s.runs.length; k += 6) for (const j of [2, 4]) best = Math.min(best, fastDistanceKm(p.lat, p.lon, s.runs[k + j], s.runs[k + j + 1]));
  return best;
};

/** One or two stray houses. Now and then such a record has the wrong ZIP or spot, so it needs a second opinion. */
const lone = (s: Street) => s.runs.length <= 12 && s.runs.every((v, i) => i % 6 !== 1 || v === s.runs[i - 1]);
export interface Found { place: Place; off: number; lone: boolean }

export type Squares = (row: number, col: number) => Promise<Street[]>;
const NONE = 'Unincorporated';
const BOROUGH: Record<string, string> = { '100': 'New York', '101': 'New York', '102': 'New York', '103': 'Staten Island', '104': 'Bronx', '112': 'Brooklyn' };

export class StreetNames {
  constructor(private square: Squares, private townAt: (p: LatLon) => string | undefined = () => undefined) {}

  private async around(p: LatLon, km: number, whole = false): Promise<Street[]> {
    const h = km / 111, w = h / Math.cos((p.lat * Math.PI) / 180), asks: Promise<Street[]>[] = [];
    for (let r = Math.floor((p.lat - h) * 4); r <= Math.floor((p.lat + h) * 4); r++) for (let c = Math.floor((p.lon - w) * 4); c <= Math.floor((p.lon + w) * 4); c++) asks.push(this.square(r, c));
    // One square that won't load shouldn't hide what the others have.
    const got = await Promise.allSettled(asks), good = got.flatMap((g) => (g.status === 'fulfilled' ? [g.value] : []));
    if (!good.length || (whole && good.length < got.length)) throw new Error('streets');
    return good.flat();
  }

  private label(number: string, s: Street, at: LatLon): Place {
    // New York files its addresses under neighborhoods. Its mail goes by borough.
    const borough = s.state === 'NY' ? BOROUGH[s.zip.slice(0, 3)] : undefined;
    const city = borough ?? (s.city && !s.city.startsWith(NONE) && !/ county$/i.test(s.city) ? s.city : this.townAt(at) ?? '');
    return { name: number ? `${number} ${s.name}` : s.name, detail: [city, `${s.state} ${s.zip}`.trim()].filter(Boolean).join(', '), lat: at.lat, lon: at.lon };
  }

  /** Houses whose number is on record and whose street starts with what was typed. A wrong or missing type still matches. */
  async find(number: string, typed: string, where: (LatLon & { town?: string; state?: string })[]): Promise<Found[]> {
    const house = digits(number), said = plain(typed);
    if (!said.length || !(house > 0)) return [];
    const near = await this.within(12, number, house, said, where);
    // The far side of a big metro is worth a second look, but only when nothing closer fits.
    return near.length ? near : this.within(30, number, house, said, where);
  }

  private async within(km: number, number: string, house: number, said: string[], where: (LatLon & { town?: string; state?: string })[]): Promise<Found[]> {
    const spots = where.slice(0, 4), loaded = await Promise.all(spots.map((p) => this.around(p, km).catch(() => [] as Street[])));
    const all = [...new Set(loaded.flatMap((l, i) => l.filter((s) => !spots[i].state || s.state === spots[i].state)))];
    const far = (at: LatLon) => Math.min(...spots.map((p, i) => fastDistanceKm(p.lat, p.lon, at.lat, at.lon) + i * 15));
    for (const loose of [false, true]) {
      const out: (Found & { far: number })[] = [], seen = new Set<string>();
      for (const s of all) {
        const off = fits(said, s, loose);
        if (off === undefined) continue;
        const at = houseOn(s, house);
        if (!at) continue;
        const place = this.label(number, s, at), town = plain(place.detail.split(',')[0]).join(' ');
        // The same street and number in the next town over is a different house.
        const elsewhere = spots.every((p) => p.town && plain(p.town).join(' ') !== town);
        if (elsewhere && off >= 1) continue;
        const k = `${place.name}|${place.detail}`.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k); out.push({ place, off: elsewhere ? off + 1 : off, far: far(at), lone: lone(s) });
      }
      if (!out.length) continue;
      out.sort((a, b) => a.off - b.off || a.far - b.far);
      return out.filter((x) => x.off < out[0].off + 0.5).slice(0, 7);
    }
    return [];
  }

  /** The same check by the open map's roads, for streets that aren't on record. Only ask when `check` didn't fail. */
  async road(p: Place): Promise<Place | undefined> {
    return settle(p, (await this.around(p, 1)).map((s) => ({ name: s.name, km: away(s, p) })));
  }

  /**
   * Checks an address or street found elsewhere against the record and puts its name right. The answer is undefined
   * when the record has no street like it close by. It fails when part of the record couldn't be read, since that says
   * nothing about the street.
   */
  async check(p: Place): Promise<Place | undefined> {
    const m = /^(\d+[a-z]?(?:-\d+)?)\s+(.*)$/i.exec(p.name), number = m && !/^\d+(st|nd|rd|th)$/i.test(m[1]) ? m[1] : '';
    const want = pieces(number ? m![2] : p.name);
    if (!want.core) return undefined;
    const house = number ? digits(number) : 0;
    const same = (await this.around(p, 1)).filter((s) => { const has = parts(s); return has.core === want.core && !(numbered(want.core) && has.type && want.type && has.type !== want.type); }).map((s) => {
      const has = parts(s), at = house ? houseOn(s, house) : undefined, far = at ? fastDistanceKm(p.lat, p.lon, at.lat, at.lon) : away(s, p);
      return { s, at: at && far < 2 ? at : undefined, far, type: Number(has.type !== want.type), turn: Number(has.turn !== want.turn) };
    }).filter((x) => x.far < (x.at ? 2 : 1));
    if (!same.length) { await this.around(p, 1, true); return undefined; }
    // The street that has the house comes first, then one that is already called this, then the closest.
    const [best] = same.sort((a, b) => Number(!a.at) - Number(!b.at) || a.type - b.type || a.turn - b.turn || a.far - b.far);
    // A few records leave the type off. The name that has one is fuller.
    if (!parts(best.s).type && want.type) return best.at ? { ...p, ...best.at } : p;
    if (!best.at) return { ...p, name: number ? `${number} ${best.s.name}` : best.s.name };
    return this.label(number, best.s, best.at);
  }
}

/**
 * Puts a street's name right by the roads the map has around it, closest first. A road that is already called this
 * settles it. Another type only counts when the house stands right by that road, since a Marlow Court can be around the
 * corner from Marlow Street. A direction the map leaves off stays.
 */
export function settle(p: Place, roads: { name: string; km: number }[]): Place | undefined {
  const m = /^(\d+[a-z]?(?:-\d+)?)\s+(.*)$/i.exec(p.name), number = m && !/^\d+(st|nd|rd|th)$/i.test(m[1]) ? `${m[1]} ` : '';
  const said = number ? m![2] : p.name, want = pieces(said);
  if (!want.core) return undefined;
  const same = roads.map((r) => ({ ...r, has: pieces(r.name) })).filter((r) => r.has.core === want.core && r.km < 1).sort((a, b) => a.km - b.km);
  if (!same.length) return undefined;
  const alike = same.filter((r) => r.has.type === want.type), exact = alike.find((r) => r.has.turn === want.turn);
  if (exact) return { ...p, name: number + exact.name };
  const near = numbered(want.core) ? undefined : same.find((r) => r.km < 0.25 && r.has.type && (!want.turn || !r.has.turn || r.has.turn === want.turn));
  if (alike.length || !near) return p;
  if (!want.turn || near.has.turn) return { ...p, name: number + near.name };
  const w = said.split(' ');
  return { ...p, name: number + (direction(w[0].toLowerCase()) ? `${w[0]} ${near.name}` : `${near.name} ${w[w.length - 1]}`) };
}

const STATE = Object.fromEntries(STATES.map(([name, letters]) => [letters, plain(name)]));

/** How far off the typed words are from a street, or undefined when it's another street. */
export function fits(said: string[], s: Street, loose = false): number | undefined {
  const { own, type, turn, words: name } = parts(s);
  const same = (typed: string, w: string, last: boolean) => typed === w || (last && w.startsWith(typed)) || (loose && typed.length > 4 && nearly(typed, w));
  let i = 0, off = loose ? 1 : 0, turned = '';
  while (i < said.length - 1 && direction(said[i]) && !same(said[i], name[0], false)) turned += direction(said[i++])!;
  const start = name.findIndex((w) => same(said[i], w, i === said.length - 1));
  if (start < 0 || (start && said[i].length < 4)) return undefined;
  if (start) off += 0.5;
  let k = start;
  while (i < said.length && k < name.length && same(said[i], name[k], i === said.length - 1)) { i++; k++; }
  if (k < name.length && i < said.length) off += 0.5;
  const rest = [...plain(s.city), ...(STATE[s.state] ?? []), s.state.toLowerCase(), s.zip];
  for (; i < said.length; i++) {
    const w = said[i], last = i === said.length - 1;
    if (TYPE[w] && TYPE[w] === type) continue;
    if (direction(w) && (turn === direction(w) || turn === turned + direction(w))) { turned = turn; continue; }
    if (rest.some((r) => r === w || (last && !!r && r.startsWith(w)))) continue;
    if (last && own[own.length - 1].startsWith(w)) continue;
    // 29th Street and 29th Avenue are different roads. Marlow Street and Marlow Road are most likely the same one.
    if ((TYPE[w] && !numbered(name.join(' '))) || direction(w)) off += 1; else return undefined;
  }
  if (turned && turn !== turned) return off + 1;
  // "5th Ave" can mean "SW 5th Ave", but a plain 5th Avenue goes first.
  return turn && !said.some(direction) ? off + 0.1 : off;
}

const loaded = new Map<string, Promise<Street[]>>();
/** Squares come from the site itself, so no address leaves it. A square with nothing on record has no file. */
const fetched = (folder: string): Squares => (row, col) => {
  const key = `${folder}/${row}/${-col}`;
  let got = loaded.get(key);
  if (!got) {
    got = (async () => {
      const r = await fetch(`${key}.bin`, { signal: AbortSignal.timeout(12_000) });
      if (r.status === 404) return [];
      if (!r.ok || !r.body) throw new Error(String(r.status));
      return readSquare(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(), row, col);
    })();
    loaded.set(key, got);
    got.catch(() => loaded.delete(key));
    if (loaded.size > 60) loaded.delete(loaded.keys().next().value!);
  }
  return got;
};
export const liveSquare = fetched('streets');
/** Roads from the open map, only where the record has no such street. */
export const liveRoads = fetched('roads');
