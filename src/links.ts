import type { LatLon } from './engine/geo';
import type { TripPlan } from './engine/planner';
import type { Avoid } from './services/net';
import type { Road } from './session';
import type { TripPoint } from './store';

export interface NavStop extends LatLon { name: string; kind: 'place' | 'via' | 'charge' }

/** Every place to drive through in order, charging stops included. */
export function navStops(points: TripPoint[], road: Pick<Road, 'pointKm'>, plan: TripPlan): NavStop[] {
  const all = [
    ...points.map((p, i) => ({ km: road.pointKm[i] + (i === points.length - 1 ? 0.01 : 0), lat: p.lat, lon: p.lon, name: p.name, kind: p.via ? 'via' as const : 'place' as const })),
    ...plan.stops.map((s) => ({ km: s.routeKm, lat: s.charger.lat, lon: s.charger.lon, name: s.charger.name, kind: 'charge' as const })),
  ].sort((a, b) => a.km - b.km);
  return all.map(({ km: _, ...s }) => s);
}

const at = (s: LatLon) => `${s.lat.toFixed(6)},${s.lon.toFixed(6)}`;

/** Google Maps takes nine stops between the ends, so longer trips come in parts that pick up where the last one ended. */
export function googleLinks(stops: NavStop[], avoid: Avoid): string[] {
  const out: string[] = [];
  const no = [avoid.tolls && 'tolls', avoid.highways && 'highways', avoid.ferries && 'ferries'].filter(Boolean).join(',');
  for (let i = 0; i < stops.length - 1; i += 10) {
    const part = stops.slice(i, i + 11);
    const q = new URLSearchParams({ api: '1', origin: at(part[0]), destination: at(part[part.length - 1]), travelmode: 'driving' });
    if (part.length > 2) q.set('waypoints', part.slice(1, -1).map(at).join('|'));
    if (no) q.set('avoid', no);
    out.push(`https://www.google.com/maps/dir/?${q}`);
  }
  return out;
}

export function appleLink(stops: NavStop[], avoid: Avoid): string {
  const q = new URLSearchParams({ source: at(stops[0]), destination: at(stops[stops.length - 1]), mode: 'driving' });
  for (const s of stops.slice(1, -1)) q.append('waypoint', at(s));
  const no = [avoid.tolls && 'tolls', avoid.highways && 'highways'].filter(Boolean).join(',');
  if (no) q.set('avoid', no);
  return `https://maps.apple.com/directions?${q}`;
}
