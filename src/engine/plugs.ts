/** DC fast charging plugs used in the US, in display order. */
export type Plug = 'NACS' | 'CCS1' | 'CHAdeMO';
export const PLUGS: Plug[] = ['NACS', 'CCS1', 'CHAdeMO'];

/** Reads the feed's names ("CCS", "NACS (J3400)") and NREL's codes ("J1772COMBO", "TESLA"). Level 2 returns undefined. */
export function parsePlug(raw: string): Plug | undefined {
  const u = raw.toUpperCase().replace(/\s/g, '');
  if (u.includes('CHADEMO')) return 'CHAdeMO';
  if (u.includes('J1772COMBO') || u.includes('CCS')) return 'CCS1';
  if (u.includes('NACS') || u.includes('J3400') || u.includes('J3271') || u === 'TESLA') return 'NACS';
  return undefined;
}

export function parsePlugs(list: string[]): Plug[] {
  const found = new Set(list.map(parsePlug));
  return PLUGS.filter((p) => found.has(p));
}

/** A station fits when it has a plug the car or one of its adapters takes. No plug listed counts as a fit. */
export const plugFits = (station: Plug[], port: Plug, adapters: Plug[]) =>
  !station.length || station.some((p) => p === port || adapters.includes(p));

/** "NACS", "CCS with your adapter", or undefined when the listing has no plug. */
export function plugToUse(station: Plug[], port: Plug, adapters: Plug[]): string | undefined {
  if (station.includes(port)) return port;
  const a = station.find((p) => adapters.includes(p));
  return a && `${a === 'CCS1' ? 'CCS' : a} with your adapter`;
}
