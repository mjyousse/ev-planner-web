import type { LatLon } from '../engine/geo';
import type { HourlyWeather, Place, Services } from './net';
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

const list = (ps: LatLon[], k: 'lat' | 'lon') => ps.map((p) => p[k].toFixed(3)).join(',');

/** Mapzen's terrain tiles on AWS Open Data: free, no key, and height is packed in each pixel's color. */
const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/9/';
const heights = new Map<string, Promise<Uint8ClampedArray>>();
function heightTile(x: number, y: number): Promise<Uint8ClampedArray> {
  const k = `${x}/${y}`;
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
async function groundHeight(points: LatLon[]): Promise<number[]> {
  return Promise.all(points.map(async (p) => {
    const t = tileSpot(p), d = await heightTile(t.x, t.y), i = (t.py * 256 + t.px) * 4;
    return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
  }));
}

export const live: Services = {
  route: osrmRoute,
  tolls: tollRoads,

  async search(q, near, signal) {
    const p = new URLSearchParams({ q, limit: '9', lang: 'en' });
    if (near) { p.set('lat', near.lat.toFixed(2)); p.set('lon', near.lon.toFixed(2)); }
    const r = await fetch(`${PHOTON}api/?${p}`, { signal });
    return r.ok ? parsePhoton(await r.json(), q) : [];
  },

  async nameOf(at) {
    try {
      const r = await fetch(`${PHOTON}reverse?lat=${at.lat.toFixed(5)}&lon=${at.lon.toFixed(5)}&lang=en`);
      const p = r.ok ? parsePhoton(await r.json())[0] : undefined;
      if (p) return { ...p, ...at };
    } catch { /* the pin still works without a name */ }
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
