import { fastDistanceKm } from './geo';

/**
 * Toll estimates. No free source prices a whole route, so this multiplies the tolled miles by each road's published
 * rate and adds the flat toll of any bridge or tunnel on the way. Rates are for a car with a toll tag, in 2026 dollars.
 *
 * Per mile: the 2026 comparison of 47 toll roads by CDM Smith in the Pennsylvania Turnpike Commission's Fast Facts
 * (July 2026), plus agency figures for the Oklahoma, Austin and Orlando roads. Bridges and tunnels: agency toll
 * schedules for 2026, or the newest one found. `mail` is what a car without a tag pays, as a multiple.
 */
export interface TolledRoad { name: string; also?: string[]; km: number; pieces: [lon: number, lat: number][][] }
export interface TollEstimate { total: number; parts: { name: string; cost: number }[]; /** Some of it used a typical rate, since this road's own wasn't at hand. */ rough: boolean }

type Box = [south: number, west: number, north: number, east: number];
interface Rate { road: RegExp; box: Box; perMile: number; mail?: number }

const TX: Box = [25.8, -106.7, 36.6, -93.5], FL: Box = [24.4, -87.7, 31.1, -79.9], CA: Box = [32.5, -124.5, 42.1, -114.1], CO: Box = [36.9, -109.1, 41.1, -102];
const AUSTIN: Box = [29.6, -98.2, 30.9, -97.2], HOUSTON: Box = [29, -96.2, 30.6, -94.6], DALLAS: Box = [32.3, -97.9, 33.5, -96.2], ORLANDO: Box = [28, -81.9, 29, -80.6], MIAMI: Box = [25.2, -80.9, 26.5, -80];
const RATES: Rate[] = [
  { road: /express lane|express toll|texpress|managed|i ?-?66|495 express/i, box: [24, -125, 49.5, -66], perMile: 0.4, mail: 1.5 },
  { road: /183A/i, box: AUSTIN, perMile: 0.43, mail: 1.5 }, { road: /130/, box: TX, perMile: 0.23, mail: 1.4 }, { road: /290|183|71|45 ?SW/i, box: AUSTIN, perMile: 0.3, mail: 1.5 }, { road: /./, box: AUSTIN, perMile: 0.21, mail: 1.4 },
  { road: /./, box: HOUSTON, perMile: 0.16, mail: 1.5 }, { road: /./, box: DALLAS, perMile: 0.21, mail: 2 },
  { road: /garden state/i, box: [38.9, -75.6, 41.4, -73.8], perMile: 0.07, mail: 1 }, { road: /atlantic city/i, box: [38.9, -75.6, 41.4, -73.8], perMile: 0.15, mail: 1 },
  { road: /./, box: [25.3, -81.7, 26.4, -80.4], perMile: 0.05, mail: 1.1 /* Alligator Alley, narrowed below */ },
  { road: /turnpike|SR ?91\b|FL ?91\b/i, box: FL, perMile: 0.085, mail: 1.25 }, { road: /869|sawgrass/i, box: FL, perMile: 0.11, mail: 1.25 }, { road: /./, box: ORLANDO, perMile: 0.13, mail: 1.5 }, { road: /./, box: MIAMI, perMile: 0.16, mail: 2 },
  { road: /241|261|133|foothill|eastern/i, box: CA, perMile: 0.49, mail: 1 }, { road: /73|san joaquin/i, box: CA, perMile: 0.64, mail: 1 },
  { road: /470/, box: CO, perMile: 0.3, mail: 1.6 }, { road: /northwest/i, box: CO, perMile: 0.74, mail: 1.6 },
  { road: /355|veterans/i, box: [36.9, -91.6, 42.6, -87], perMile: 0.13, mail: 2 },
  { road: /\b1\b|korean/i, box: [38.4, -75.8, 39.7, -75], perMile: 0.06, mail: 1 },
  { road: /895|pocahontas/i, box: [36.5, -83.7, 39.5, -75.2], perMile: 0.68, mail: 1.2 }, { road: /267|dulles|greenway/i, box: [36.5, -83.7, 39.5, -75.2], perMile: 0.42, mail: 1 }, { road: /76|powhite/i, box: [36.5, -83.7, 39.5, -75.2], perMile: 0.26, mail: 1 },
  { road: /540|885|147|triangle/i, box: [33.8, -84.4, 36.6, -75.4], perMile: 0.25, mail: 1.5 }, { road: /74|monroe/i, box: [33.8, -84.4, 36.6, -75.4], perMile: 0.16, mail: 1.5 },
  { road: /everett|\b3\b|spaulding|\b16\b/i, box: [42.6, -72.6, 45.4, -70.6], perMile: 0.04, mail: 1.4 },
];

/** For a toll road not named above, the usual rate in its state. Smaller boxes win where they overlap. */
const STATES: [Box, number, number][] = [
  [[38.4, -75.8, 39.9, -75.35], 0.37, 1], [[42.6, -72.6, 45.4, -70.6], 0.06, 1.4], [[41.2, -73.6, 42.9, -69.9], 0.06, 2], [[38.9, -75.2, 41.4, -73.85], 0.18, 1.15], [[43, -71.1, 47.5, -66.9], 0.06, 1.1], [[37.9, -79.5, 39.72, -75.8], 0.2, 1.5],
  [[39.72, -80.52, 42.3, -74.7], 0.18, 1.9], [[37.2, -82.7, 40.6, -80.5], 0.1, 1.6], [[36.5, -83.7, 39.5, -75.2], 0.35, 1.3], [[40.4, -79.8, 45.1, -71.8], 0.05, 1.75], [[32, -83.4, 35.3, -78.5], 0.27, 1.2], [[33.8, -84.4, 36.6, -75.4], 0.2, 1.5],
  [[38.4, -84.81, 42.4, -80.5], 0.07, 1.5], [[37.7, -88.1, 41.8, -84.81], 0.1, 1.1], [[36.9, -91.6, 42.6, -87.5], 0.055, 2], [[33.6, -103.1, 37.0, -94.4], 0.065, 1.9], [[37.0, -102.1, 40.1, -94.5], 0.05, 2], [FL, 0.12, 1.25], [CO, 0.35, 1.6], [TX, 0.21, 1.5], [CA, 0.45, 1],
];
const TYPICAL = 0.18;

/** `toward` is the way traffic pays, as degrees from north; leave it out when both ways do. */
interface Crossing { name: string; lat: number; lon: number; toll: number; mail: number; toward?: number; reach?: number }
const pa = (name: string, lat: number, lon: number, toward = 90): Crossing => ({ name, lat, lon, toll: 15.8, mail: 23.3, toward, reach: 0.8 });
const mta = (name: string, lat: number, lon: number): Crossing => ({ name, lat, lon, toll: 7.46, mail: 12.03 });
const bay = (name: string, lat: number, lon: number, toward: number): Crossing => ({ name, lat, lon, toll: 8.5, mail: 8.5, toward, reach: 3 });
const CROSSINGS: Crossing[] = [
  pa('George Washington Bridge', 40.8517, -73.9527), pa('Lincoln Tunnel', 40.7625, -74.0115), pa('Holland Tunnel', 40.7274, -74.0211), pa('Goethals Bridge', 40.6350, -74.1930), pa('Outerbridge Crossing', 40.5247, -74.2469), pa('Bayonne Bridge', 40.6421, -74.1421, 180),
  mta('Verrazzano-Narrows Bridge', 40.6066, -74.0447), mta('RFK Bridge', 40.7826, -73.9258), mta('Bronx-Whitestone Bridge', 40.8015, -73.8294), mta('Throgs Neck Bridge', 40.8006, -73.7936), mta('Queens-Midtown Tunnel', 40.7455, -73.9640), mta('Hugh L. Carey Tunnel', 40.6945, -74.0136),
  { name: 'Henry Hudson Bridge', lat: 40.8777, lon: -73.9221, toll: 3.42, mail: 8.87 }, { name: 'Cuomo Bridge', lat: 41.0711, lon: -73.8906, toll: 7.25, mail: 12.69, toward: 90, reach: 2.5 },
  { name: 'Delaware Memorial Bridge', lat: 39.6893, lon: -75.5186, toll: 5, mail: 6, toward: 270, reach: 2 },
  { name: 'Tydings Bridge', lat: 39.5860, lon: -76.1003, toll: 8, mail: 12, toward: 45, reach: 6 }, { name: 'Hatem Bridge', lat: 39.5566, lon: -76.0867, toll: 8, mail: 12, toward: 45 },
  { name: 'Fort McHenry Tunnel', lat: 39.2627, lon: -76.5793, toll: 4, mail: 6, reach: 2 }, { name: 'Baltimore Harbor Tunnel', lat: 39.2514, lon: -76.5764, toll: 4, mail: 6 }, { name: 'Bay Bridge', lat: 38.9930, lon: -76.3780, toll: 4, mail: 6, toward: 90, reach: 4 }, { name: 'Nice/Middleton Bridge', lat: 38.3620, lon: -76.9910, toll: 6, mail: 9, reach: 2 },
  { name: 'Chesapeake Bay Bridge-Tunnel', lat: 37.0350, lon: -76.0780, toll: 16, mail: 16, reach: 14 },
  { name: 'Golden Gate Bridge', lat: 37.8199, lon: -122.4783, toll: 10.25, mail: 11.25, toward: 180 }, bay('Bay Bridge', 37.8180, -122.3480, 270), bay('Richmond-San Rafael Bridge', 37.9340, -122.4330, 270), bay('San Mateo Bridge', 37.5970, -122.2120, 270), bay('Dumbarton Bridge', 37.5070, -122.1170, 270),
  bay('Benicia Bridge', 38.0400, -122.1230, 0), bay('Carquinez Bridge', 38.0610, -122.2250, 45), bay('Antioch Bridge', 38.0240, -121.7510, 0),
  { name: 'Tacoma Narrows Bridge', lat: 47.2690, lon: -122.5510, toll: 4.5, mail: 6.5, toward: 90 }, { name: 'SR 520 Bridge', lat: 47.6400, lon: -122.2600, toll: 4, mail: 6, reach: 2 }, { name: 'SR 99 Tunnel', lat: 47.6050, lon: -122.3380, toll: 1.85, mail: 3.85 },
  { name: 'Ben Franklin Bridge', lat: 39.9529, lon: -75.1340, toll: 6, mail: 6, toward: 270 }, { name: 'Walt Whitman Bridge', lat: 39.9053, lon: -75.1296, toll: 6, mail: 6, toward: 270 }, { name: 'Betsy Ross Bridge', lat: 39.9845, lon: -75.0665, toll: 6, mail: 6, toward: 270 }, { name: 'Commodore Barry Bridge', lat: 39.8281, lon: -75.3728, toll: 6, mail: 6, toward: 270 },
  { name: 'Delaware Water Gap Bridge', lat: 40.9690, lon: -75.1190, toll: 2, mail: 5, toward: 270 }, { name: 'I-78 Bridge', lat: 40.6570, lon: -75.1950, toll: 2, mail: 5, toward: 270 }, { name: 'Scudder Falls Bridge', lat: 40.2590, lon: -74.8480, toll: 2, mail: 5, toward: 270 },
  { name: 'Newport Pell Bridge', lat: 41.5050, lon: -71.3480, toll: 4, mail: 6, reach: 2 }, { name: 'Lake Pontchartrain Causeway', lat: 30.2000, lon: -90.1230, toll: 5, mail: 5, toward: 180, reach: 20 }, { name: 'Sunshine Skyway', lat: 27.6200, lon: -82.6550, toll: 1.62, mail: 1.9, reach: 6 },
  { name: 'Chicago Skyway', lat: 41.7190, lon: -87.5480, toll: 8.1, mail: 8.1, reach: 5 }, { name: 'RiverLink, Louisville', lat: 38.2640, lon: -85.7435, toll: 2.79, mail: 5.57 }, { name: 'RiverLink East End', lat: 38.3410, lon: -85.6440, toll: 2.79, mail: 5.57 },
  { name: 'Mackinac Bridge', lat: 45.8174, lon: -84.7278, toll: 4, mail: 4, reach: 3 },
];

const inside = ([s, w, n, e]: Box, lat: number, lon: number) => lat >= s && lat <= n && lon >= w && lon <= e;
const area = ([s, w, n, e]: Box) => (n - s) * (e - w);
/** Interstate 75 across the Everglades is the only toll road in its box that runs east to west there. */
const alley = (names: string, lat: number, lon: number) => /75|alligator|everglades/i.test(names) && lat > 26 && lat < 26.3 && lon < -80.4 && lon > -81.8;

export function estimateTolls(roads: TolledRoad[], tag = true): TollEstimate {
  const by = new Map<string, number>(), paid = new Map<string, [north: number, east: number][]>();
  let rough = false;
  const add = (name: string, cost: number) => { if (cost > 0) by.set(name, (by.get(name) ?? 0) + cost); };
  for (const t of roads) for (const piece of t.pieces) {
    if (piece.length < 2 || piece.reduce((d, p, i) => (i ? d + fastDistanceKm(piece[i - 1][1], piece[i - 1][0], p[1], p[0]) : 0), 0) < 0.2) continue;
    const names = [t.name, ...(t.also ?? [])].join(' '), [x, y] = piece[piece.length >> 1], a = piece[0], b = piece[piece.length - 1];
    const north = b[1] - a[1], east = (b[0] - a[0]) * Math.cos((y * Math.PI) / 180);
    const met = CROSSINGS.filter((c) => piece.some(([lon, lat]) => fastDistanceKm(lat, lon, c.lat, c.lon) < (c.reach ?? 1.3)));
    for (const c of met) {
      if (c.toward !== undefined && north * Math.cos((c.toward * Math.PI) / 180) + east * Math.sin((c.toward * Math.PI) / 180) <= 0) continue;
      // One crossing can come in several pieces, and a round trip crosses twice, so pay once for each way.
      const ways = paid.get(c.name) ?? [];
      if (ways.some(([n, e]) => n * north + e * east > 0)) continue;
      paid.set(c.name, [...ways, [north, east]]);
      add(c.name, tag ? c.toll : c.mail);
    }
    let km = 0;
    for (let i = 1; i < piece.length; i++) {
      const [lon, lat] = piece[i];
      if (met.some((c) => fastDistanceKm(lat, lon, c.lat, c.lon) < Math.max(3, (c.reach ?? 0) * 1.6))) continue;
      km += fastDistanceKm(piece[i - 1][1], piece[i - 1][0], lat, lon);
    }
    if (km < (met.length ? 2 : 0.05)) continue;
    const miles = km / 1.609344;
    if (/bridge|tunnel|causeway/i.test(names) && !/turnpike|expressway|parkway/i.test(names) && miles < 8) { if (CROSSINGS.some((c) => fastDistanceKm(y, x, c.lat, c.lon) < 6)) continue; add(t.name, tag ? 4 : 6); rough = true; continue; }
    const rate = RATES.find((r) => inside(r.box, y, x) && r.road.test(names) && (r.perMile !== 0.05 || alley(names, y, x)));
    const state = rate ? undefined : STATES.filter(([box]) => inside(box, y, x)).sort((p, q) => area(p[0]) - area(q[0]))[0];
    if (!rate && !state) rough = true;
    const perMile = rate?.perMile ?? state?.[1] ?? TYPICAL, mail = rate?.mail ?? state?.[2] ?? 1.5;
    add(t.name, miles * perMile * (tag ? 1 : mail));
  }
  const parts = [...by].map(([name, cost]) => ({ name, cost })).sort((p, q) => q.cost - p.cost);
  return { total: parts.reduce((s, p) => s + p.cost, 0), parts, rough };
}
