import type { Profile, Scale } from '../engine/profile';
import { distance, esc, height } from '../format';

/** One road in the side view. Picking it takes that road. */
export interface ProfileCard { act: 'road' | 'other'; i: number; name: string; facts: string; note?: string; on: boolean; profile: Profile; kWh: number; stops: number[] }

const W = 1000, HILL = 46, USE = 26;
const r1 = (x: number) => Math.round(x * 10) / 10;

/** The ground, filled with the hills' colors, over bars for the energy each stretch takes. All roads share one scale. */
export function strip(p: Profile, s: Scale): string {
  const x = (km: number) => r1((km / s.km) * W), y = (m: number) => r1(4 + (1 - (m - s.low) / (s.high - s.low)) * (HILL - 10));
  const between = (a: number, b: number) => {
    const inside = p.high.filter(([k]) => k > a && k < b), at = (k: number) => { const i = p.high.findIndex((h) => h[0] >= k), q = p.high[i < 0 ? p.high.length - 1 : i], o = p.high[Math.max(0, (i < 0 ? p.high.length : i) - 1)], span = q[0] - o[0]; return span > 0 ? o[1] + ((q[1] - o[1]) * (k - o[0])) / span : q[1]; };
    return [[a, at(a)], ...inside, [b, at(b)]].map(([k, m]) => `L${x(k)} ${y(m)}`).join('');
  };
  const ground = p.high.length ? p.hills.map((h) => `<path class="${h.slope}" d="M${x(h.from)} ${HILL}${between(h.from, h.to)}L${x(h.to)} ${HILL}z"/>`).join('') : '';
  const zero = r1((USE * s.use) / (s.use + s.back)), k = zero / s.use;
  const bars = p.use.map((u) => { const t = r1(Math.abs(u.whPerKm) * k); return `<rect class="${u.whPerKm < 0 ? 'back' : 'use'}" x="${x(u.from)}" width="${r1(Math.max(x(u.to) - x(u.from) - 1.5, 1))}" y="${u.whPerKm < 0 ? zero : r1(zero - t)}" height="${t}"/>`; }).join('');
  return `${ground ? `<svg class="ground" viewBox="0 0 ${W} ${HILL}" preserveAspectRatio="none" aria-hidden="true">${ground}</svg>` : ''}<svg class="energy" viewBox="0 0 ${W} ${USE}" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>`;
}

export const perKWh = (km: number, kWh: number, miles: boolean) => `${((miles ? km / 1.609344 : km) / Math.max(kWh, 0.01)).toFixed(1)} ${miles ? 'mi' : 'km'}/kWh`;

export function profileHTML(cards: ProfileCard[], s: Scale, miles: boolean): string {
  const hilly = cards.some((c) => c.profile.high.length);
  return `<p class="key">${hilly ? `<span><i class="climb"></i><i class="steep-climb"></i>Up</span><span><i class="drop"></i><i class="steep-drop"></i>Down</span><span>From ${height(s.low, miles)} to ${height(Math.max(...cards.flatMap((c) => c.profile.high.map((h) => h[1]))), miles)}</span>` : ''}<span><i class="use"></i>Energy per ${miles ? 'mile' : 'km'}${s.back > 0 ? '<i class="back"></i>gets some back' : ''}</span></p>
    ${cards.map((c, n) => `<button type="button" class="side" data-act="${c.act}" data-i="${c.i}" data-side="${n}" aria-pressed="${c.on}" aria-label="${esc(`${c.name}, ${c.facts}, ${Math.round(c.kWh)} kWh, ${perKWh(c.profile.km, c.kWh, miles)}`)}">
      <span class="who"><b>${esc(c.name)}</b>${c.note ? `<em>${esc(c.note)}</em>` : ''}<span>${c.facts}</span><span>${Math.round(c.kWh)} kWh, ${perKWh(c.profile.km, c.kWh, miles)}</span></span>
      <span class="strip" style="--end:${r1((c.profile.km / s.km) * 100)}%">${strip(c.profile, s)}${c.stops.map((k, i) => `<u style="left:${r1((k / s.km) * 100)}%">${i + 1}</u>`).join('')}</span></button>`).join('')}`;
}

/** "Mile 62, 9,100 ft, 5% up, 1.9 mi/kWh" */
export function spotText(at: { heightM?: number; grade: number; whPerKm: number }, km: number, miles: boolean): string {
  const g = Math.round(Math.abs(at.grade));
  return [`${distance(km, miles)} in`, at.heightM === undefined ? '' : height(at.heightM, miles), at.heightM !== undefined && g >= 1 ? `${g}% ${at.grade > 0 ? 'up' : 'down'}` : '', at.whPerKm <= 0 ? 'getting energy back' : perKWh(1000, at.whPerKm, miles)].filter(Boolean).join(', ');
}
