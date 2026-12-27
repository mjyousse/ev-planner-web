import type { Plug } from './plugs';

export interface TimeOfDayRate { start: string; end: string; price_per_kwh: number | null; label?: string | null }

export interface PriceInfo {
  perKWh: number;
  /** feed = DCFC Tracker's data through the EV Price Feed, estimate = the network's typical rate. */
  source: 'feed' | 'estimate';
  note?: string;
  memberPrice?: number;
  perMinute?: number;
  sessionFee?: number;
  idleFee?: number;
  timeOfDay?: TimeOfDayRate[];
  sourceName?: string;
  sourceUrl?: string;
  /** Day the price was last seen to change. */
  updated?: string;
}

/** Where the car would charge. Built once from the feed, then placed along each route. */
export interface Station {
  id: number;
  name: string;
  network: string;
  address: string;
  city: string;
  state: string;
  lat: number;
  lon: number;
  stalls: number;
  kw: number;
  kwIsGuess: boolean;
  plugs: Plug[];
  /** false = Teslas only, null = the feed doesn't know. */
  openToOthers: boolean | null;
  dealer: boolean;
  hours?: string;
  price: PriceInfo;
}

export interface Charger extends Station {
  routeKm: number;
  detourKm: number;
  /** Another pass by the same charger, on a trip that comes back this way. */
  again?: boolean;
}

export const isTeslaSite = (network: string) => { const n = network.toLowerCase(); return n.includes('tesla') && !n.includes('destination'); };

/** Tesla's older sites top out at 150 kW and only work with Teslas. */
export const OLD_TESLA_KW = 150;

/**
 * Whether a Tesla site takes other brands: true, false, or null when nothing in the feed says. Prices come first because
 * they're newer than the listing. Tesla only sets a price for other brands where it lets them charge.
 */
export function openToOthers(f: Pick<FeedStation, 'member_price' | 'price_per_kwh' | 'price_note' | 'open_to_non_tesla' | 'hours' | 'max_kw'>, plugs: Plug[]): boolean | null {
  // Two sites have both prices, a listing that says Teslas only and no power. One's own Tesla page shows no price for others.
  if (f.member_price != null && f.price_per_kwh != null) return f.open_to_non_tesla === false && !f.max_kw ? null : true;
  if (/tesla rate/i.test(f.price_note ?? '')) return false;
  if (f.open_to_non_tesla != null) return f.open_to_non_tesla;
  return /nacs partner/i.test(f.hours ?? '') || plugs.includes('CCS1') || null;
}

/** Can this car charge at this Tesla site at all? A membership changes the price and never this. */
export function teslaSiteOpen(s: Pick<Station, 'network' | 'openToOthers' | 'kw' | 'kwIsGuess'>, teslaCar: boolean): 'yes' | 'unconfirmed' | 'no' {
  if (!isTeslaSite(s.network) || teslaCar || s.openToOthers === true) return 'yes';
  if (s.openToOthers === false) return 'no';
  return s.kw <= OLD_TESLA_KW ? 'no' : 'unconfirmed';
}

/** Typical top power by network, used only when the listing has none. */
export function networkPowerKW(network: string): number {
  const n = network.toLowerCase();
  if (n.includes('tesla')) return 250;
  if (n.includes('electrify america')) return 350;
  if (n.includes('ionna')) return 400;
  if (n.includes('rivian')) return 220;
  if (n.includes('evgo')) return 150;
  if (n.includes('chargepoint')) return 125;
  if (n.includes('bp') || n.includes('pulse')) return 150;
  if (n.includes('shell')) return 150;
  if (n.includes('circle k') || n.includes('couche')) return 150;
  if (n.includes('francis')) return 150;
  if (n.includes('walmart')) return 350;
  return 100;
}

/** Typical price for someone without a membership, used only when the feed has none. */
export function networkPricePerKWh(network: string, teslaMember = false): number {
  const n = network.toLowerCase();
  if (n.includes('tesla')) return teslaMember ? 0.43 : 0.58;
  if (n.includes('electrify america')) return 0.56;
  if (n.includes('ionna')) return 0.55;
  if (n.includes('evgo')) return 0.62;
  if (n.includes('chargepoint')) return 0.49;
  if (n.includes('rivian')) return 0.53;
  if (n.includes('bp') || n.includes('pulse')) return 0.59;
  if (n.includes('shell')) return 0.55;
  return 0.52;
}

export const estimatePrice = (network: string, teslaMember = false): PriceInfo => ({ perKWh: networkPricePerKWh(network, teslaMember), source: 'estimate', note: 'typical for this network' });

/** Energy at $/kWh plus per-minute and session fees. */
export const sessionCost = (p: PriceInfo, kWh: number, minutes: number) => kWh * p.perKWh + (p.perMinute ?? 0) * minutes + (p.sessionFee ?? 0);

/** $/kWh for comparing stations. A site priced by the minute isn't free, so its minutes count at a typical power. */
export const comparePrice = (s: Pick<Station, 'price' | 'kw'>) => s.price.perKWh + ((s.price.perMinute ?? 0) * 60) / Math.min(Math.max(s.kw, 20), 120);

export const rateText = (p: Pick<PriceInfo, 'perKWh' | 'perMinute'>) =>
  p.perKWh === 0 ? (p.perMinute ? `$${p.perMinute.toFixed(2)}/min` : 'Free') : `$${p.perKWh.toFixed(2)}/kWh`;

export function feesText(p: PriceInfo): string | undefined {
  const parts: string[] = [];
  if (p.perMinute != null && p.perKWh > 0) parts.push(`$${p.perMinute.toFixed(2)} per minute`);
  if (p.sessionFee) parts.push(`$${p.sessionFee.toFixed(2)} to start`);
  if (p.idleFee) parts.push(`$${p.idleFee.toFixed(2)} per minute after you finish`);
  return parts.length ? parts.join(', ') : undefined;
}

const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
export function inWindow(w: TimeOfDayRate, minuteOfDay: number): boolean {
  const a = toMin(w.start), b = toMin(w.end);
  return a === b || (a < b ? minuteOfDay >= a && minuteOfDay < b : minuteOfDay >= a || minuteOfDay < b);
}

/** The price at a local minute of the day. The Tesla member rate isn't split by time in the feed, so it stays. */
export function priceAt(p: PriceInfo, minuteOfDay?: number): PriceInfo {
  if (minuteOfDay == null || p.note === 'member' || !p.timeOfDay?.length) return p;
  const w = p.timeOfDay.find((t) => t.price_per_kwh != null && inWindow(t, minuteOfDay));
  return w && w.price_per_kwh !== p.perKWh ? { ...p, perKWh: w.price_per_kwh! } : p;
}

/** One record from the EV Price Feed (the fields used here). */
export interface FeedStation {
  nrel_id: number | null;
  station_ref?: string;
  network?: string;
  name?: string;
  address?: string;
  city?: string;
  state?: string;
  lat?: number;
  lon?: number;
  dc_ports?: number | null;
  connectors?: string[] | null;
  max_kw?: number | null;
  facility_type?: string | null;
  hours?: string | null;
  open_to_non_tesla?: boolean | null;
  price_per_kwh?: number | null;
  member_price?: number | null;
  per_minute?: number | null;
  session_fee?: number | null;
  idle_fee?: number | null;
  time_of_day?: TimeOfDayRate[] | null;
  free?: boolean | null;
  price_source?: string;
  price_note?: string | null;
  source_url?: string | null;
  verified_on?: string | null;
  price_changed_at?: string | null;
}

const SOURCE_NAMES: Record<string, string> = { dcfctracker: 'DCFC Tracker', published: 'the network’s published rate', network_site: 'the network’s website', nrel: 'NREL' };

/** `teslaMember` is what Tesla charges its own cars and paying members. At a Tesla-only site the listed price is already that. */
export function feedPrice(f: FeedStation, network: string, teslaMember = false): PriceInfo | undefined {
  if (f.price_source === 'none' || !(f.free || f.price_per_kwh != null || f.per_minute != null)) return undefined;
  const tesla = isTeslaSite(network);
  const member = teslaMember && tesla && f.member_price != null;
  return {
    perKWh: member ? f.member_price! : f.free ? 0 : f.price_per_kwh ?? 0,
    source: 'feed', note: member ? 'member' : tesla ? 'non-member' : undefined,
    memberPrice: f.member_price ?? undefined, perMinute: f.per_minute ?? undefined, sessionFee: f.session_fee ?? undefined, idleFee: f.idle_fee ?? undefined,
    timeOfDay: f.time_of_day?.length && !member ? f.time_of_day : undefined,
    sourceName: SOURCE_NAMES[f.price_source ?? ''] ?? 'EV Price Feed', sourceUrl: f.source_url ?? undefined, updated: f.price_changed_at ?? f.verified_on ?? undefined,
  };
}

/** Same rule as Kotlin's String.hashCode, so stations without an NREL id keep the id the apps give them. */
const hash = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0; return h; };
export const feedStationId = (f: FeedStation): number | undefined => f.nrel_id ?? (f.station_ref ? -(hash(f.station_ref) & 0x3fffffff) - 1 : undefined);
