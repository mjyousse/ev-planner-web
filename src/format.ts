const KM_PER_MI = 1.609344;
export const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const pct = (p: number) => `${Math.round(p)}%`;
export const money = (d: number) => `$${d.toFixed(2)}`;
/** An estimate, so no cents once it's more than a few dollars. */
export const about = (d: number) => (d >= 5 ? `$${Math.round(d)}` : dollars(d));
export const dollars = (d: number) => (d >= 100 ? `$${Math.round(d)}` : `$${d.toFixed(2)}`);
export const distance = (km: number, miles: boolean) => { const v = miles ? km / KM_PER_MI : km; return `${v < 10 ? v.toFixed(1).replace(/\.0$/, '') : Math.round(v).toLocaleString('en-US')} ${miles ? 'mi' : 'km'}`; };
/** Feet or meters the way people say them: "990 ft", "3,400 ft". */
export const height = (m: number, miles: boolean) => { const v = miles ? m * 3.28084 : m, r = v < 1000 ? 10 : 50; return `${(Math.round(v / r) * r).toLocaleString('en-US')} ${miles ? 'ft' : 'm'}`; };
export function duration(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}
export const temperature = (c: number, miles: boolean) => (miles ? `${Math.round((c * 9) / 5 + 32)}°F` : `${Math.round(c)}°C`);
export function wind(headMs: number, miles: boolean): string | undefined {
  const v = Math.abs(headMs) * (miles ? 2.23694 : 3.6);
  return v < (miles ? 3 : 5) ? undefined : `${Math.round(v)} ${miles ? 'mph' : 'km/h'} ${headMs > 0 ? 'headwind' : 'tailwind'}`;
}
export const clock = (ms: number, zone?: string) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
export const weekday = (ms: number, zone?: string) => new Date(ms).toLocaleDateString('en-US', { weekday: 'short', timeZone: zone });
export const monthDay = (ms: number | string, zone?: string) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: zone });
/** "2026-12-22" as a local day, so it doesn't slip to the day before. */
export const feedDay = (raw: string) => (/^\d{4}-\d{2}-\d{2}$/.test(raw) ? monthDay(`${raw}T12:00:00`) : monthDay(raw));
