import type { Station } from './pricing';

/** The slowest chargers a trip may use, in kW. The phone apps offer the same choices. 0 is any speed. */
export const SPEEDS = [0, 50, 100, 150, 250, 350];

type Power = Pick<Station, 'kw' | 'kwIsGuess'>;
/** A site that doesn't list its power never counts as fast. */
export const fastEnough = (c: Power, min: number) => !min || (!c.kwIsGuess && c.kw >= min);
/** A saved value from before these choices goes to the next one down. */
export const snapSpeed = (kw: unknown) => (typeof kw === 'number' ? SPEEDS.filter((x) => x <= kw).at(-1) ?? 0 : 0);

export const speedName = (min: number) => (min ? `${min}+` : 'Any');
export const speedText = (min: number) => (min ? `${min} kW and faster` : 'any speed');
export const powerText = (c: Power) => (c.kwIsGuess ? 'speed not listed' : `${Math.round(c.kw)} kW`);

/** What to say when a road needs chargers slower than asked. `used` is what it settled for. */
export function slowerNote(asked: number, used: number, elsewhere: boolean, detour = ''): string {
  const got = used ? speedText(used) : 'chargers of any speed';
  if (detour) return `Keeping to ${speedText(asked)} would add about ${detour}. This is the closest that doesn’t: ${got}.`;
  return elsewhere ? `This road doesn’t work with only ${speedText(asked)}, so it uses ${got}. Another road in the list does.`
    : `No route works with only ${asked} kW and faster chargers. This is the closest that does: ${got}.`;
}
