import type { Station } from './pricing';

/** The slowest chargers a trip may use, in kW, the same choices as in the phone apps. 0 is any speed. */
export const SPEEDS = [0, 50, 150, 250, 350];

type Power = Pick<Station, 'kw' | 'kwIsGuess'>;
/** A site that doesn't list its power never counts as fast. */
export const fastEnough = (c: Power, min: number) => !min || (!c.kwIsGuess && c.kw >= min);
/** A saved value from before these choices goes to the next one down. */
export const snapSpeed = (kw: unknown) => (typeof kw === 'number' ? SPEEDS.filter((x) => x <= kw).at(-1) ?? 0 : 0);

export const speedName = (min: number) => (min ? `${min}+` : 'Any');
export const speedText = (min: number) => (min ? `${min} kW and up` : 'any speed');
/** "250 kW", or "~250 kW" when the site doesn't say and it's what the network usually has. */
export const powerText = (c: Power) => `${c.kwIsGuess ? '~' : ''}${Math.round(c.kw)} kW`;

/** What to say when a road needs chargers slower than asked. `used` is what it settled for, `detour` what keeping to it would add. */
export function slowerNote(asked: number, used: number, elsewhere: boolean, detour = ''): string {
  if (detour) return `Keeping to ${speedText(asked)} would add about ${detour}. This one uses ${speedText(used)}.`;
  return elsewhere ? `This road doesn’t work with only ${asked} kW chargers, so it uses ${speedText(used)}. Another road in the list keeps to them.`
    : `No trip works with only ${asked} kW chargers. This one uses ${speedText(used)}.`;
}
