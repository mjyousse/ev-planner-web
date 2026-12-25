import fs from 'node:fs';
import { routeFromCoordinates, type DrivingRoute } from '../src/engine/geo';
import type { Charger, FeedStation, Station } from '../src/engine/pricing';
import type { TripOptions } from '../src/engine/trip';
import { EV9_GTLINE } from '../src/engine/vehicles';
import { offlineFeed, offlineServices } from '../src/services/offline';

/** Straight northbound route of `km` length at `speedKmh` with 1 km points. */
export function straightRoute(km: number, speedKmh = 110): DrivingRoute {
  const coords = Array.from({ length: Math.round(km) + 1 }, (_, i) => ({ lat: 30 + i / 111.19, lon: -97 }));
  const r = routeFromCoordinates(coords, (km / speedKmh) * 3600, 1);
  return { ...r, points: r.points.map((p) => ({ ...p, speedLimitKmh: speedKmh })) };
}

let nextId = 1;
export function station(routeKm: number, o: Partial<Station> = {}): Station {
  return { id: nextId++, name: `Site at ${routeKm}`, network: 'Electrify America', address: '', city: '', state: 'TX', lat: 30 + routeKm / 111.19, lon: -96.997, stalls: 4, kw: 350, kwIsGuess: false,
    plugs: ['NACS'], openToOthers: true, dealer: false, price: { perKWh: 0.5, source: 'feed' }, ...o };
}
export const charger = (routeKm: number, o: Partial<Charger> = {}): Charger => ({ ...station(routeKm, o), routeKm, detourKm: 0.3, ...o });

export const options = (o: Partial<TripOptions> = {}): TripOptions => ({
  vehicle: EV9_GTLINE, startSoC: 90, targetArrivalSoC: 15, minChargerArrivalSoC: 10, maxChargeSoC: 90, stopsBias: 0.75, cheapestMaxExtraMinutes: 60, operatingCostPerMile: 0.2, skipDealers: true,
  preferBiggerSites: true, networks: [], maxPricePerKWh: 0, minKW: 0, teslaMember: false, useWeather: false, speedFactor: 1, maxSpeedKmh: 128.7, correction: 1, departureMinuteOfDay: 480, ...o });

const read = (f: string) => JSON.parse(fs.readFileSync(`preview/data/${f}.json`, 'utf8'));
/** The preview's own highways, cities and saved charger list, so whole trips run with no network. */
export const offline = () => ({ services: offlineServices(read('roads'), JSON.parse(fs.readFileSync('public/towns.json', 'utf8'))), feed: offlineFeed(read('stations') as FeedStation[], '2026-12-24T17:29:00Z') });
