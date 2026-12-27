import type { PlannedStop } from '../engine/planner';
import { plugToUse } from '../engine/plugs';
import { powerText } from '../engine/speed';
import { feesText, isTeslaSite, rateText, teslaSiteOpen } from '../engine/pricing';
import { isTeslaCar } from '../engine/vehicles';
import { clock, distance, duration, esc, feedDay, height, money, pct, temperature, weekday, wind } from '../format';
import type { Planned } from '../session';
import type { Settings, Trip } from '../store';
import { zoneAt, type Block } from '../timeline';
import type { TripPlan } from '../engine/planner';
import { hillTotals, MIN_HILL_M, type HillTotals } from '../engine/slopes';
import { icon } from './look';

export interface ListState {
  trip: Trip;
  settings: Settings;
  planned?: Planned;
  plan?: TripPlan;
  blocks: Block[];
  open: Set<number>;
  editing?: string;
  nearby: Map<number, string[] | 'asking' | 'failed'>;
}

const STAYS: [number, string][] = [[0, 'No stay'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], [90, '1.5 hours'], [120, '2 hours'], [180, '3 hours'], [240, '4 hours'], [480, '8 hours'], [600, '10 hours'], [720, '12 hours'], [1440, 'A day']];
const pick = (act: string, i: number, label: string, value: number, list: [number, string][]) =>
  `<select data-act="${act}" data-i="${i}" aria-label="${esc(label)}">${(list.some(([v]) => v === value) ? list : [...list, [value, duration(value)] as [number, string]].sort((a, b) => a[0] - b[0])).map(([v, t]) => `<option value="${v}"${v === value ? ' selected' : ''}>${t}</option>`).join('')}</select>`;

/** The itinerary: your places, the charges between them, and the drive that connects each pair. */
export function listHTML(s: ListState): string {
  const { trip, planned, plan } = s;
  const road = planned && plan ? planned.roads[planned.road] : undefined;
  // The plan only knows places that are filled in, so match them up by key.
  const slot = new Map(planned?.points.map((p, i) => [p.key, i]) ?? []);
  const fits = !!road && trip.points.filter(Boolean).every((p, i) => planned!.points[i]?.key === p!.key) && planned!.points.length === trip.points.filter(Boolean).length;
  const startDay = planned ? new Date(planned.leaveAt).toDateString() : '';
  const when = (min: number, km: number) => {
    const ms = planned!.leaveAt + min * 60_000, zone = road ? zoneAt(road.zones, km) : undefined;
    return `${new Date(ms).toDateString() === startDay ? '' : `${weekday(ms, zone)} `}${clock(ms, zone)}`;
  };
  let letters = 0;
  const place = (i: number): string => {
    const p = trip.points[i], first = i === 0, last = i === trip.points.length - 1;
    const kind = first ? 'start' : last ? 'end' : p?.via ? 'via' : 'stop';
    const mark = kind === 'stop' ? String.fromCharCode(65 + letters++) : kind === 'end' ? icon('flag') : '';
    const at = p ? slot.get(p.key) : undefined;
    const drive = fits && at ? s.blocks.find((b) => b.kind === 'drive' && b.point === at) : undefined;
    const stay = fits && at ? s.blocks.find((b) => b.kind === 'stay' && b.point === at) : undefined;
    let sub = '';
    if (first && p) sub = `${fits ? `Leave ${when(0, 0)} with` : 'Leave with'} ${number('start', trip.startSoC, 5, 100, 'Battery when you leave, percent')}`;
    else if (last && p) sub = `${drive ? `${when(drive.to, drive.km1)} with ${pct(drive.socTo)}. Want at least` : 'Arrive with at least'} ${number('arrive', trip.arriveSoC, 0, 90, 'Least battery when you arrive, percent')}`;
    else if (drive && !p?.via) sub = `${when(drive.to, drive.km1)} with ${pct(drive.socTo)}${stay && stay.to > stay.from ? `, leave ${when(stay.to, stay.km1)}${stay.socTo > stay.socFrom + 0.5 ? ` with ${pct(stay.socTo)}` : ''}` : ''}`;
    const name = !p || s.editing === p.key ? `<div data-search="${i}"></div>`
      : `<button type="button" class="name" data-act="edit" data-i="${i}" title="Change this place">${p.via ? 'Through ' : ''}${esc(p.name)}</button>${p.detail && !p.via ? `<small class="where">${esc(p.detail)}</small>` : ''}`;
    const stays = kind === 'stop' && p ? `<div class="picks">${pick('dwell', i, `How long you stay at ${p.name}`, p.dwell, STAYS)}${pick('charge-here', i, `Charging while at ${p.name}`, p.chargeTo ?? 0, [[0, 'No charging'], [80, 'Charge to 80%'], [90, 'Charge to 90%'], [100, 'Charge to 100%']])}</div>` : '';
    const movable = trip.points.length > 1;
    return `<li class="place ${kind}" data-row="${i}">
      <button type="button" class="grip" ${movable ? 'data-grip' : ''} data-act="grip" data-i="${i}" aria-label="${esc(p ? `Move ${p.name}` : 'Move this row')}. Drag it, or press the up and down arrow keys.">${icon('grip')}</button>
      <span class="mark" ${movable ? 'data-grip' : ''} aria-hidden="true">${mark}</span>
      <div class="body">${name}${sub ? `<p>${sub}</p>` : ''}${stays}</div>
      ${trip.points.length > 2 || p ? `<button type="button" class="ghost" data-act="remove" data-i="${i}" aria-label="Remove ${esc(p?.name ?? 'this row')}">${icon('x')}</button>` : ''}</li>`;
  };
  const number = (act: string, v: number, min: number, max: number, label: string) => `<span class="num"><input type="number" inputmode="numeric" data-act="${act}" min="${min}" max="${max}" step="5" value="${v}" aria-label="${label}">%</span>`;

  const out: string[] = [];
  trip.points.forEach((p, i) => {
    const at = p ? slot.get(p.key) : undefined;
    if (fits && at) {
      // Everything that happens between the place before and this one.
      const end = s.blocks.findIndex((b) => b.kind === 'drive' && b.point === at);
      let from = end;
      while (from > 0 && s.blocks[from - 1].kind !== 'stay' && !(s.blocks[from - 1].kind === 'drive' && s.blocks[from - 1].point != null)) from--;
      for (const b of s.blocks.slice(from, end + 1)) {
        if (b.kind === 'drive') out.push(leg(b, s, plan!));
        else out.push(charge(plan!.stops[b.stop!], b, s, when(b.from, b.km0)));
      }
    }
    out.push(place(i));
  });
  return out.join('');
}

function leg(b: Block, s: ListState, plan: TripPlan): string {
  if (b.km1 - b.km0 < 0.3) return '';
  const miles = s.settings.miles, w = b.stop != null ? plan.stops[b.stop].legWeather : plan.finalLegWeather;
  const sky = [w?.temperatureC != null ? temperature(w.temperatureC, miles) : '', w ? wind(w.headwindMs, miles) ?? '' : ''].filter(Boolean).join(', ');
  const road = s.planned!.roads[s.planned!.road], hills = hillTotals(road.route, b.km0, b.km1);
  return `<li class="leg"><span>${distance(b.km1 - b.km0, miles)}</span><span>${duration(b.to - b.from)}</span>${sky ? `<span>${sky}</span>` : ''}${hills ? `<em>${hillText(hills, miles)}</em>` : ''}</li>`;
}
/** "Up 990 ft, down 1,100 ft" */
export function hillText(h: HillTotals, miles: boolean): string {
  const t = [h.up >= MIN_HILL_M && `up ${height(h.up, miles)}`, h.down >= MIN_HILL_M && `down ${height(h.down, miles)}`].filter(Boolean).join(', ') || 'flat';
  return t[0].toUpperCase() + t.slice(1);
}

function charge(x: PlannedStop, b: Block, s: ListState, time: string): string {
  const c = x.charger, n = b.stop! + 1, open = s.open.has(c.id), v = s.planned!.options.vehicle;
  const access = teslaSiteOpen(c, isTeslaCar(v)), unsure = access === 'unconfirmed';
  const pinned = s.trip.pinned.find((p) => p.id === c.id);
  const near = s.nearby.get(c.id);
  const row = (k: string, val: string | undefined) => (val ? `<div><dt>${k}</dt><dd>${val}</dd></div>` : '');
  const plug = plugToUse(c.plugs, v.port, v.adapters);
  const tod = x.price.timeOfDay?.filter((t) => t.price_per_kwh != null).map((t) => `${esc(hour(t.start))} to ${esc(hour(t.end))} $${t.price_per_kwh!.toFixed(2)}`).join(', ');
  const priceNote = x.price.source === 'estimate' ? 'No price listed. This is typical for the network.' : `${esc(x.price.sourceName ?? '')}${x.price.updated ? `, last changed ${feedDay(x.price.updated)}` : ''}`;
  return `<li class="charge" data-charge="${c.id}">
    <button type="button" class="head" data-act="open" data-id="${c.id}" aria-expanded="${open}">
      <span class="sign">${n}</span>
      <span class="body"><b class="name">${esc(c.name)}</b><small>${esc(sameName(c.name, c.network) ? c.city : c.network)}, ${powerText(c)}, ${c.stalls} stall${c.stalls === 1 ? '' : 's'}</small>${pinned ? '<small class="pick">Your pick</small>' : ''}</span>
      <span class="cost"><b>${x.cost < 0.005 ? 'Free' : money(x.cost)}</b><small>${rateText(x.price)}${x.price.source === 'estimate' ? ' est.' : ''}</small></span>
      <span class="run"><span class="facts"><span>${time}</span><span>${pct(x.arriveSoC)} to ${pct(x.departSoC)}</span><span>${duration(x.chargeMinutes)}</span></span>
        <span class="cell" aria-hidden="true"><i style="left:${x.arriveSoC}%;width:${x.departSoC - x.arriveSoC}%"></i><u style="width:${x.arriveSoC}%"></u></span></span></button>
    ${unsure && !open ? `<p class="hint">${icon('warn')}Not confirmed for other cars</p>` : ''}
    ${open ? `<div class="more">
      <div class="step"><span>Charge up to</span><button type="button" data-act="less" data-stop="${b.stop}" aria-label="Charge 5% less">−</button><b>${pct(x.departSoC)}</b><button type="button" data-act="more" data-stop="${b.stop}" aria-label="Charge 5% more">+</button>${pinned ? `<button type="button" class="link" data-act="auto" data-id="${c.id}">Let it choose</button>` : ''}</div>
      <dl>${row('Address', esc([c.address, c.city, c.state].filter(Boolean).join(', ')))}${row('Plug', plug && esc(plug))}${row('Price', `${rateText(x.price)}. ${priceNote}`)}${row('By time', tod)}${row('Fees', feesText(x.price))}
        ${row('Members', x.price.memberPrice != null && x.price.memberPrice !== x.price.perKWh ? `$${x.price.memberPrice.toFixed(2)}/kWh${isTeslaSite(c.network) ? ' with Tesla’s membership' : ''}` : undefined)}${row('Hours', c.hours && esc(c.hours))}
        ${row('Tesla site', access === 'yes' && isTeslaSite(c.network) && !isTeslaCar(v) ? `Takes other brands, your ${esc(v.name)} included. Start the charge in the Tesla app.` : undefined)}${row('Check', unsure ? 'Tesla hasn’t confirmed this site takes other cars. Look in their app before you count on it.' : undefined)}${row('Nearby', Array.isArray(near) ? (near.length ? esc(near.join(', ')) : 'Nothing mapped within a short walk') : near === 'asking' ? 'Looking' : near === 'failed' ? 'Didn’t load. Try again in a minute.' : undefined)}</dl>
      <div class="acts"><button type="button" data-act="skip" data-id="${c.id}">${pinned ? 'Don’t stop here' : 'Skip this one'}</button>${pinned ? '' : `<button type="button" data-act="keep" data-id="${c.id}">Always stop here</button>`}<button type="button" data-act="see" data-id="${c.id}">See on map</button>${near ? '' : `<button type="button" data-act="food" data-id="${c.id}">Food nearby</button>`}</div></div>` : ''}</li>`;
}

const sameName = (a: string, b: string) => a.toLowerCase().includes(b.toLowerCase().split(' ')[0]);
export function hour(t: string): string {
  const [h, m] = t.split(':').map(Number);
  if (h % 24 === 0 && !m) return 'midnight';
  if (h === 12 && !m) return 'noon';
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h % 24 < 12 ? 'AM' : 'PM'}`;
}
