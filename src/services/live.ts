import { distanceKm, type LatLon } from '../engine/geo';
import { STATES } from './states';
import { StreetNames, liveRoads, liveSquare, pieces, settle, written } from './streets';
import { liveTowns, townPlace, type TownList } from './towns';
import { Turnstile, type HourlyWeather, type Place, type Services } from './net';
import { osrmRoute, tollRoads } from './osrm';

const PHOTON = 'https://photon.komoot.io/';

/** Reads the answers. A town whose name starts with what was typed goes ahead of a shop or church named after it. */
export function parsePhoton(j: any, q = ''): Place[] {
  const out: Place[] = [], typed = q.toLowerCase().split(/[\s,]+/)[0];
  const town = (f: any) => Number(!!typed && f.properties?.osm_key === 'place' && /city|town|village|hamlet/.test(f.properties.osm_value ?? '') && String(f.properties.name ?? '').toLowerCase().startsWith(typed));
  for (const f of [...(j?.features ?? [])].sort((a, b) => town(b) - town(a))) {
    const p = f.properties ?? {};
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const name = p.name || street || p.city;
    if (!name || !f.geometry) continue;
    const detail = [...new Set([p.name && street, p.city, p.state, p.countrycode === 'US' ? '' : p.country].filter((x) => x && x !== name))].join(', ');
    out.push({ name, detail, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] });
  }
  return out.filter((p, i) => out.findIndex((q) => q.name === p.name && q.detail === p.detail) === i).slice(0, 7);
}

/** Roughly the United States, Alaska and Hawaii included. The charger list stops at the border. */
const US = '-170,18,-66,72';
/** Photon turns people away for a while when they type fast, so it's asked rarely and left alone after a refusal. */
const pace = new Turnstile(700);
let resting = 0;
async function photon(q: string, near: LatLon | undefined, signal: AbortSignal, more = ''): Promise<any> {
  if (Date.now() < resting) throw new Error('resting');
  const p = new URLSearchParams({ q, limit: '10', lang: 'en', bbox: US });
  if (near) { p.set('lat', near.lat.toFixed(2)); p.set('lon', near.lon.toFixed(2)); }
  await pace.pass(signal);
  try {
    const r = await fetch(`${PHOTON}api/?${p}${more}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json(), home = (j.features ?? []).filter((f: any) => f.properties?.countrycode === 'US');
    return home.length ? { ...j, features: home } : j;
  } catch (e) { if (!signal.aborted) resting = Date.now() + 30_000; throw e; }
}

/** OpenStreetMap's own search. Its rules forbid asking on every letter, so it only runs when Enter is pressed. */
async function nominatim(q: string, signal: AbortSignal): Promise<Place[]> {
  const p = new URLSearchParams({ q, format: 'jsonv2', addressdetails: '1', limit: '6', countrycodes: 'us' });
  const r = await fetch(`https://nominatim.openstreetmap.org/search?${p}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
  return r.ok ? parseNominatim(await r.json()) : [];
}
export function parseNominatim(j: any): Place[] {
  return (Array.isArray(j) ? j : []).map((x: any): Place => {
    const a = x.address ?? {}, street = [a.house_number, a.road].filter(Boolean).join(' '), town = a.city ?? a.town ?? a.village ?? a.hamlet ?? a.county ?? '';
    const name = x.name || street || town || String(x.display_name ?? '').split(',')[0];
    return { name, detail: [...new Set([street, town, [a.state, a.postcode].filter(Boolean).join(' ')].filter((v) => v && v !== name))].join(', '), lat: +x.lat, lon: +x.lon };
  }).filter((p) => p.name && Number.isFinite(p.lat));
}

/** "1100 congress ave, austin" starts with a house number. "7 Eleven" and "4th Street" don't. */
export const houseNumber = (q: string) => /^\s*(\d+[a-z]?(?:-\d+)?)\s+(?!eleven\b|flags\b)(\S.*)$/i.exec(q)?.slice(1) as [string, string] | undefined;

/**
 * Finds towns, street addresses and businesses. Towns come from a list on the site, so they show at once. House numbers
 * come from the Census Bureau, which has the number range of nearly every block in the country. Everything else comes
 * from the open map, which is missing many house numbers.
 */
async function findPlaces(q: string, near: (LatLon & { also?: LatLon[] }) | undefined, signal: AbortSignal, final = false): Promise<Place[]> {
  const quiet = <T>(p: Promise<T>, none: T) => p.catch(() => { signal.throwIfAborted(); return none; });
  const towns = await quiet(liveTowns() as Promise<TownList | undefined>, undefined);
  const last = async (some: Place[]) => (some.length || !(final || /^\s*\d{5}\s*$/.test(q)) ? some : quiet(nominatim(q, signal), []));
  const house = houseNumber(q);
  if (!house) {
    const own = (towns?.find(q, near, 5) ?? []).map(townPlace);
    // Two or three towns fit, so there's no need to ask anyone else until more is typed.
    const mapped = q.length < 4 || (own.length > 2 && !final) ? [] : await quiet(photon(q, near, signal).then((j) => parsePhoton(j, q)), []);
    const best = mapped.filter((p) => missed(q, p) === 0);
    return last(mergePlaces([...own, ...best, ...mapped]).slice(0, 7));
  }
  const [number, rest] = house, end = towns?.endOf(q);
  const names = new StreetNames(liveSquare, (p) => towns?.nearest(p)?.t[0]);
  // The official record comes first. It has most house numbers, new ones too, and the name each street really has.
  const own = await quiet(names.find(number, end ? end.street.replace(/^\s*\S+\s+/, '') : rest, end ? end.towns.slice(0, 2).map((t) => ({ lat: t[2], lon: t[3], town: t[0], state: t[1] })) : near ? spread([near, ...(near.also ?? [])]) : []), []);
  signal.throwIfAborted();
  const sure = own.filter((x) => x.off < 1).map((x) => x.place);
  if (sure.length && !own[0].lone) return Promise.all(sure.map((p, i) => (i < 3 ? fuller(p, signal) : p)));
  const tries = end ? [q, ...end.towns.map((t) => `${end.street}, ${t[0]}, ${t[1]}`)] : [q, ...(near && towns ? towns.around(near) : []).map((t) => `${q}, ${t[0]}, ${t[1]}`)];
  // It guesses when it has no match, so an answer on the other side of town or in another one doesn't count.
  const asked = pieces(end ? end.street.replace(/^\s*\S+\s+/, '') : rest.split(',')[0]);
  const fair = (list: Place[]) => list.filter((p) => {
    const { core, turn, type } = pieces(houseNumber(p.name)?.[1] ?? p.name);
    if (/^\d/.test(core) && asked.type && type && type !== asked.type) return false;
    return !(asked.turn && turn && turn !== asked.turn) && (!end || end.towns.some((t) => distanceKm(p, { lat: t[2], lon: t[3] }) < 60));
  });
  const got = fair((await Promise.all([...new Set(tries)].map((t) => quiet(censusFind(t, signal), [])))).flat());
  const from = end ? { lat: end.towns[0][2], lon: end.towns[0][3] } : near, away = (p: Place) => (from ? distanceKm(from, p) : 0);
  const best = (list: Place[]) => mergePlaces(list.map((p) => ({ p, m: missed(rest, p), d: away(p) })).sort((a, b) => a.m - b.m || a.d - b.d).map((x) => x.p));
  const sorted = async (list: Place[]) => {
    const named = await Promise.all(best(list).slice(0, 7).map((p) => rightName(p, names, signal)));
    return best([...own.filter((x) => !(x.lone && named.length)).map((x) => x.place), ...named]).slice(0, 7);
  };
  if (got.length || own.length) return sorted(got);
  const streets = await quiet(photon(end ? `${end.street.replace(/^\s*\S+\s+/, '')} ${end.towns[0][0]}` : rest, near, signal, '&layer=street').then(parseStreets), []);
  const guessed = fair((await Promise.all(streets.slice(0, 3).map((s) => quiet(censusFind(`${number} ${s.street}, ${s.city}, ${s.state} ${s.zip}`, signal), [])))).flat());
  if (guessed.length) return sorted(guessed);
  if (final) { const found = await quiet(nominatim(q, signal), []); if (found.length) return found; }
  // Only the street that was typed, in or near the town that was typed.
  const alike = streets.filter((s) => (pieces(s.street).core === asked.core || !end) && (!end || end.towns.some((t) => distanceKm(s, { lat: t[2], lon: t[3] }) < 60)));
  const loose = alike.slice(0, 4).map((s): Place => ({ name: s.street, detail: `${s.city}, ${s.state}. Couldn’t find number ${number}, so this is the street`, lat: s.lat, lon: s.lon }));
  return mergePlaces([...loose, ...(end?.towns ?? []).slice(0, 3).map((t) => ({ ...townPlace(t), detail: `${townPlace(t).detail}. Couldn’t find that address, so this is the town` }))]).slice(0, 7);
}

/** The first three places that are well apart. */
export const spread = (list: LatLon[]) => list.filter((p, i) => list.findIndex((o) => distanceKm(o, p) < 20) === i).slice(0, 3);

/** A few official records leave off "Street" or "Road". The Census Bureau fills that in. */
async function fuller(p: Place, signal: AbortSignal): Promise<Place> {
  const street = houseNumber(p.name)?.[1] ?? p.name, has = pieces(street);
  if (has.type || /\d/.test(has.core)) return p;
  const got = await censusFind(`${p.name}, ${p.detail}`, signal).catch(() => [] as Place[]);
  signal.throwIfAborted();
  return got.length === 1 && pieces(houseNumber(got[0].name)?.[1] ?? '').core === has.core && distanceKm(got[0], p) < 2 ? { ...p, name: got[0].name } : p;
}

/** The record's name for it, or the open map's where the record has no such street. Undefined when neither knows. */
async function onList(p: Place, names: StreetNames): Promise<Place | undefined> {
  // The road list leaves out what's on record, so without the record it could point to the wrong street.
  try { return await names.check(p) ?? await new StreetNames(liveRoads).road(p); } catch { return undefined; }
}

/**
 * The Census Bureau knows where houses are, but it has some streets under the wrong name: a Road that is really a
 * Street. The official record settles it, and where there is no record, the open map does.
 */
async function rightName(p: Place, names: StreetNames, signal: AbortSignal): Promise<Place> {
  const known = await onList(p, names);
  signal.throwIfAborted();
  if (known) return known;
  // A road too new for the site's own list.
  const street = houseNumber(p.name)?.[1] ?? p.name;
  const mapped = await photon(`${street} ${p.detail.split(',')[0]}`, p, signal, '&layer=street').then(parseStreets, () => [] as Street[]);
  signal.throwIfAborted();
  return settle(p, mapped.map((s) => ({ name: s.street, km: distanceKm(s, p) }))) ?? p;
}

const SHORT: Record<string, string> = { street: 'st', avenue: 'ave', av: 'ave', boulevard: 'blvd', drive: 'dr', road: 'rd', lane: 'ln', court: 'ct', circle: 'cir', place: 'pl', parkway: 'pkwy', highway: 'hwy', trail: 'trl', terrace: 'ter', north: 'n', south: 's', east: 'e', west: 'w', northwest: 'nw', northeast: 'ne', southwest: 'sw', southeast: 'se' };
const words = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => SHORT[w] ?? w);
/** How many of the typed words a place doesn't have. The last one may be half typed. */
export function missed(typed: string, p: Place): number {
  const letters = Object.fromEntries(STATES.map(([k, v]) => [k.toLowerCase(), v.toLowerCase()]));
  const text = `${p.name}, ${p.detail}`.toLowerCase(), have = [...words(text), ...Object.entries(letters).filter(([k]) => text.includes(k)).map(([, v]) => v), ...Object.entries(letters).filter(([, v]) => words(text).includes(v)).flatMap(([k]) => k.split(' '))];
  return words(typed).filter((w, i, all) => !have.some((h) => h === w || (i === all.length - 1 && h.startsWith(w)))).length;
}

interface Street extends LatLon { street: string; city: string; state: string; zip: string }
export function parseStreets(j: any): Street[] {
  const out: Street[] = [];
  for (const f of j?.features ?? []) {
    const p = f.properties ?? {}, city = p.city ?? p.town ?? p.village ?? p.district ?? p.county ?? '';
    if (!p.name || !f.geometry || out.some((s) => s.street === p.name && s.city === city)) continue;
    out.push({ street: p.name, city, state: p.state ?? '', zip: p.postcode ?? '', lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] });
  }
  return out;
}

/** Drops the same address said twice, a few doors apart. */
export const mergePlaces = (list: Place[]) => list.filter((p, i) => list.findIndex((o) => Math.abs(o.lat - p.lat) < 0.002 && Math.abs(o.lon - p.lon) < 0.002) === i);

const CENSUS = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=jsonp&address=';
const answers = new Map<string, Promise<Place[]>>();
async function censusFind(q: string, signal: AbortSignal): Promise<Place[]> {
  const key = q.trim().toLowerCase();
  // It needs a number, a street and a town or ZIP.
  if (key.split(/[\s,]+/).length < 4) return [];
  let p = answers.get(key);
  if (!p) { p = walled(CENSUS + encodeURIComponent(q.trim())).then(parseCensus); answers.set(key, p); p.catch(() => answers.delete(key)); if (answers.size > 200) answers.delete(answers.keys().next().value!); }
  const got = await p;
  signal.throwIfAborted();
  return got;
}

export function parseCensus(j: any): Place[] {
  return (j?.result?.addressMatches ?? []).slice(0, 5).map((m: any): Place => {
    const [street, city = '', state = '', zip = ''] = String(m.matchedAddress).split(',').map((x) => x.trim());
    return { name: written(nice(street)), detail: `${nice(city)}, ${state} ${zip}`.trim(), lat: +m.coordinates.y, lon: +m.coordinates.x };
  });
}
/** "2ND ST NW" as people write it. */
const nice = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/(\d)(St|Nd|Rd|Th)\b/g, (_, d, x) => d + x.toLowerCase()).replace(/\b(Nw|Ne|Sw|Se|Us|Fm|Rm|Sh|Cr|Ih)\b/g, (x) => x.toUpperCase());

/**
 * The Census Bureau only answers other sites with a script. It runs inside a sealed frame that can't reach this page,
 * and only the plain data comes back out.
 */
let frame: Promise<HTMLIFrameElement> | undefined, calls = 0;
function walled(url: string): Promise<any> {
  frame ??= new Promise((ok) => {
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-scripts'); f.hidden = true; f.title = 'Address lookup'; f.setAttribute('aria-hidden', 'true');
    f.srcdoc = `<script>onmessage=e=>{const{id,url}=e.data,k='c'+id,s=document.createElement('script'),end=v=>{delete window[k];s.remove();parent.postMessage({id,v:v===undefined?null:JSON.stringify(v)},'*')};window[k]=end;s.onerror=()=>end();s.src=url+'&callback='+k;document.head.append(s)}<\/script>`;
    f.addEventListener('load', () => ok(f), { once: true });
    document.body.append(f);
  });
  return frame.then((f) => new Promise((ok, no) => {
    const id = ++calls;
    const done = () => { removeEventListener('message', hear); clearTimeout(late); };
    const hear = (e: MessageEvent) => { if (e.source !== f.contentWindow || e.data?.id !== id) return; done(); if (typeof e.data.v === 'string') ok(JSON.parse(e.data.v)); else no(new Error('census')); };
    const late = setTimeout(() => { done(); no(new Error('census')); }, 8000);
    addEventListener('message', hear);
    f.contentWindow!.postMessage({ id, url }, '*');
  }));
}

const list = (ps: LatLon[], k: 'lat' | 'lon') => ps.map((p) => p[k].toFixed(3)).join(',');

/** Mapzen's terrain tiles on AWS Open Data: free, no key, and height is packed in each pixel's color. */
const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
const heights = new Map<string, Promise<Uint8ClampedArray>>();
function heightTile(z: number, x: number, y: number): Promise<Uint8ClampedArray> {
  const k = `${z}/${x}/${y}`;
  let t = heights.get(k);
  if (!t) {
    t = (async () => {
      const r = await fetch(`${TERRAIN}${k}.png`, { signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(String(r.status));
      const image = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(image, 0, 0);
      return g.getImageData(0, 0, 256, 256).data;
    })();
    heights.set(k, t);
    t.catch(() => heights.delete(k));
    if (heights.size > 160) heights.delete(heights.keys().next().value!);
  }
  return t;
}
export const tileSpot = (p: LatLon, z = 9) => {
  const n = 2 ** z, lat = (p.lat * Math.PI) / 180;
  const x = ((p.lon + 180) / 360) * n, y = ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n;
  return { x: Math.floor(x), y: Math.floor(y), px: Math.min(255, Math.floor((x % 1) * 256)), py: Math.min(255, Math.floor((y % 1) * 256)) };
};
/** The finest height map that takes no more than 30 pictures for this road. A mountain road needs the detail most, and those are the short ones. */
export const heightZoom = (points: LatLon[]) => [11, 10].find((z) => new Set(points.map((p) => { const t = tileSpot(p, z); return `${t.x}/${t.y}`; })).size <= 30) ?? 9;
async function groundHeight(points: LatLon[]): Promise<number[]> {
  const z = heightZoom(points);
  return Promise.all(points.map(async (p) => {
    const t = tileSpot(p, z), d = await heightTile(z, t.x, t.y), i = (t.py * 256 + t.px) * 4;
    return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
  }));
}

export const live: Services = {
  route: osrmRoute,
  tolls: tollRoads,

  search: findPlaces,
  async rename(p) {
    if (!houseNumber(p.name)) return p;
    const towns = await liveTowns().catch(() => undefined);
    const known = await onList(p, new StreetNames(liveSquare, (at) => towns?.nearest(at)?.t[0]));
    // Only the name changes. The pin stays where the driver put it.
    return known ? { ...p, name: known.name } : p;
  },

  async nameOf(at) {
    try {
      const r = await fetch(`${PHOTON}reverse?lat=${at.lat.toFixed(5)}&lon=${at.lon.toFixed(5)}&lang=en`);
      const p = r.ok ? parsePhoton(await r.json())[0] : undefined;
      if (p) return { ...p, ...at };
    } catch { /* the pin still works without a name */ }
    const close = await liveTowns().then((l) => l.nearest(at), () => undefined);
    if (close && close.km < 40) return { name: `Near ${close.t[0]}`, detail: townPlace(close.t).detail, ...at };
    return { name: 'Dropped pin', detail: `${at.lat.toFixed(3)}, ${at.lon.toFixed(3)}`, ...at };
  },

  elevation: groundHeight,

  async weather(points, days) {
    const out: (HourlyWeather | undefined)[] = [];
    for (let i = 0; i < points.length; i += 50) {
      const c = points.slice(i, i + 50);
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${list(c, 'lat')}&longitude=${list(c, 'lon')}`
        + `&hourly=temperature_2m,wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timeformat=unixtime&timezone=auto&forecast_days=${days}`);
      const j = r.ok ? await r.json() : undefined;
      const rows: any[] = Array.isArray(j) ? j : j ? [j] : [];
      c.forEach((_, k) => {
        const h = rows[k]?.hourly;
        out.push(h?.time?.length ? { start: h.time[0], tempC: h.temperature_2m, windMs: h.wind_speed_10m, windFrom: h.wind_direction_10m, zone: rows[k].timezone, offsetSeconds: rows[k].utc_offset_seconds } : undefined);
      });
    }
    return out;
  },

  /** Places to eat and restrooms within a short walk, from OpenStreetMap. */
  async amenities(at) {
    const q = `[out:json][timeout:12];nwr(around:500,${at.lat.toFixed(5)},${at.lon.toFixed(5)})[~"^(amenity|shop|tourism)$"~"^(restaurant|fast_food|cafe|toilets|convenience|supermarket|department_store|hotel|motel)$"];out tags center 40;`;
    const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: new URLSearchParams({ data: q }), signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(String(r.status));
    const names = new Set<string>();
    for (const e of (await r.json()).elements ?? []) {
      const t = e.tags ?? {};
      const kind = t.amenity === 'toilets' ? 'Restroom' : t.shop ? 'Store' : t.tourism ? 'Hotel' : t.amenity === 'cafe' ? 'Coffee' : 'Food';
      names.add(t.name ? `${t.name}` : kind);
    }
    return [...names].slice(0, 8);
  },
};
