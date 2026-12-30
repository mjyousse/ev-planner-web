import { distanceKm, type LatLon } from './engine/geo';
import type { TripPlan } from './engine/planner';
import type { Plug } from './engine/plugs';
import { rateText, teslaSiteOpen, type Station } from './engine/pricing';
import { fastEnough, powerText, slowerNote, speedText } from './engine/speed';
import { carCanUse, energyModel, KM_PER_MILE, paysTeslaRate, planCautions, withinLimits } from './engine/trip';
import { isTeslaCar, siteKW } from './engine/vehicles';
import { about, clock, distance, dollars, duration, esc, height, monthDay, pct, weekday } from './format';
import { navStops } from './links';
import type { FeedSource } from './services/feed';
import type { Place, Services } from './services/net';
import { NoWayError, planOf, Session, showRoad, suggest, tollOf, type Planned, type Road } from './session';
import { ALREADY, whyEfficient } from './engine/efficient';
import { profileOf, scaleOf, spotOn, stretch, type Profile, type Scale } from './engine/profile';
import { hillsOf, MIN_HILL_M } from './engine/slopes';
import { addRecent, loadRecents, renameRecent, bestIndex, decodeTrip, encodeTrip, loadSettings, loadSatellite, loadSide, loadTrip, moved, newTrip, ownUse, point, saveSettings, saveSatellite, saveSide, saveTrip, shorterOrder, vehicleOf, MODES, type Mode, type Settings, type Trip, type TripPoint } from './store';
import { timeline, zoneAt, type Block } from './timeline';
import { editSettings, MODE_NAME, pickCharger, pickLeave, sendTrip, speedPicker } from './ui/dialogs';
import { listHTML } from './ui/list';
import { icon } from './ui/look';
import { MapView, type OtherRoad } from './ui/map';
import { profileHTML, spotText, type ProfileCard } from './ui/profile';
import { searchBox } from './ui/search';
import { sortable } from './ui/sort';
import { TripBar } from './ui/tripbar';
import type { StyleSpecification } from 'maplibre-gl';

export interface Env {
  services: Services;
  feed: FeedSource;
  makeWorker?: () => Worker;
  mapStyle: (dark: boolean, satellite?: boolean) => StyleSpecification;
  /** There are pictures from above to switch to. */
  satellite?: boolean;
  cities?: { name: string; lat: number; lon: number; rank: number }[];
  /** Set for the private preview. Shown at the top of the panel. */
  preview?: string;
  /** Two place names to open with when nothing is saved yet. */
  example?: [string, string];
  /** False where the page has no address that others can open. */
  shareable: boolean;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const OLD_FEED_MS = 36 * 3600_000;

interface Gap { km: number; minutes: number; cost: number }
const minus = (a: Gap, b: Gap): Gap => ({ km: a.km - b.km, minutes: a.minutes - b.minutes, cost: a.cost - b.cost });
/** "+24 mi, +31 min, +$2.10" */
export function gapText(g: Gap, miles: boolean): string {
  const sign = (x: number) => (x < 0 ? '−' : '+'), out: string[] = [];
  if (Math.abs(g.km) >= 0.8) out.push(`${sign(g.km)}${distance(Math.abs(g.km), miles)}`);
  if (Math.abs(g.minutes) >= 1) out.push(`${sign(g.minutes)}${duration(Math.abs(g.minutes))}`);
  if (Math.abs(g.cost) >= 0.05) out.push(`${sign(g.cost)}${dollars(Math.abs(g.cost))}`);
  return out.join(', ') || 'About the same';
}
/** "24 mi longer, 31 min slower, $2.10 more than I-30 East" */
function gapWords(g: Gap, miles: boolean, than: string): string {
  const out: string[] = [];
  if (Math.abs(g.km) >= 0.8) out.push(`${distance(Math.abs(g.km), miles)} ${g.km < 0 ? 'shorter' : 'longer'}`);
  if (Math.abs(g.minutes) >= 1) out.push(`${duration(Math.abs(g.minutes))} ${g.minutes < 0 ? 'faster' : 'slower'}`);
  if (Math.abs(g.cost) >= 0.05) out.push(`${dollars(Math.abs(g.cost))} ${g.cost < 0 ? 'less' : 'more'}`);
  return out.length ? `${out.join(', ')} than ${than}` : `About the same as ${than}`;
}

export class App {
  trip: Trip;
  settings: Settings;
  readonly session: Session;
  planned?: Planned;
  /** What it would be while something is still being dragged. */
  private peek?: Planned;
  private map: MapView;
  private bar: TripBar;
  private busy = '';
  private problem = '';
  private stale = false;
  private adapter?: Plug;
  private undoList: string[] = [];
  private redoList: string[] = [];
  private openStops = new Set<number>();
  private editing?: string;
  private nearby = new Map<number, string[] | 'asking' | 'failed'>();
  private ctl?: AbortController;
  private tolled?: { left: number; minutes: number; km: number; cost: number } | 'none';
  private fitNext = true;
  /** The trip without the points that bend the road, kept so a dragged road has something to be measured against. */
  private base?: { key: string; p: Planned };
  /** The driver's own road, kept while they look at a suggested one. */
  private mine?: { key: string; p: Planned; points: Trip['points'] };
  private stations: Station[] = [];
  private shown: TripPoint[] = [];

  constructor(private env: Env) {
    this.settings = loadSettings();
    const linked = env.shareable ? decodeTrip(location.hash.match(/^#t=([\w-]+)$/)?.[1] ?? '') : undefined;
    this.trip = linked?.trip ?? loadTrip() ?? newTrip(this.settings.startWith);
    if (linked) { this.settings = { ...this.settings, vehicleId: linked.vehicleId ?? this.settings.vehicleId, avoid: linked.avoid ?? this.settings.avoid, minKW: linked.minKW ?? this.settings.minKW }; history.replaceState(null, '', location.pathname + location.search); }
    if (this.trip.leaveAt && this.trip.leaveAt < Date.now()) this.trip.leaveAt = null;
    this.session = new Session(env.services, env.feed, env.makeWorker);
    this.session.onStations = () => { clearTimeout(this.dotTimer); this.dotTimer = window.setTimeout(() => void this.dots(), 250); };
    this.bar = new TripBar($('bar'), {
      hover: (km) => this.map?.point(km == null ? undefined : this.placeAt(km)),
      open: (i) => this.showStop((this.peek ?? this.planned) && this.now()?.plan.stops[i]?.charger.id),
      charge: (i, soc, done) => this.setCharge(i, soc, done),
    });
    this.map = new MapView($('map'), env.mapStyle, {
      bend: (leg, at, done) => this.bend(leg, at, done),
      movePoint: (i, at, done) => this.movePoint(i, at, done),
      swapCharger: (from, to) => this.swap(from, to),
      openCharger: (s) => this.chargerPop(s),
      openStop: (id) => this.showStop(id),
      tapMap: (at, xy) => void this.spotPop(at, xy),
      hoverRoad: (km) => this.bar.atKm(km),
      pickRoad: (id) => { const i = +id.slice(1); if (id[0] === 'r') this.change2((t) => { t.road = i; }); else this.adopt(i); },
      look: (pts) => void this.session.loadStates(this.env.feed.states(pts)),
      satellite: saveSatellite,
    }, env.cities, env.satellite ? loadSatellite() : undefined);
    this.wire();
    this.paint();
    if (env.example && !linked && !loadTrip()) void this.show(env.example); else void this.replan();
    void this.rename();
  }

  /** Addresses saved or shared before the official street names were here may have a wrong one. */
  private async rename() {
    const fix = this.env.services.rename;
    if (!fix) return;
    for (const p of [...this.trip.points, ...loadRecents()]) {
      if (!p || !/^\d/.test(p.name)) continue;
      const was = p.name, { name } = await fix({ name: was, detail: p.detail, lat: p.lat, lon: p.lon }).catch(() => p);
      if (name === was) continue;
      renameRecent(was, name);
      for (const q of this.trip.points) if (q && q.name === was) q.name = name;
      saveTrip(this.trip); this.paint();
    }
  }
  private async show(names: [string, string]) {
    const found = await Promise.all(names.map(async (n) => (await this.env.services.search(n, undefined, new AbortController().signal))[0]));
    if (found.every(Boolean) && !this.trip.points.some(Boolean)) { this.trip.points = found.map((p) => point(p)); void this.replan(); this.list(true); }
  }
  private dotTimer = 0;

  // What's on screen

  private now(): { p: Planned; plan: TripPlan; blocks: Block[] } | undefined {
    const p = this.peek ?? this.planned;
    if (!p || (!this.peek && this.stale && this.elsewhere(p))) return undefined;
    const road = p.roads[p.road], plan = planOf(road, this.trip.mode);
    return { p, plan, blocks: timeline(road, plan, p.points, p.options) };
  }
  /** The trip starts or ends in another place now, so the last plan's figures say nothing about it. */
  private elsewhere(p: Planned) {
    return [0, -1].some((i) => { const now = this.trip.points.at(i), was = p.points.at(i); return !now || !was || distanceKm(now, was) > 25; });
  }
  private placeAt(km: number): LatLon | undefined {
    const n = this.now();
    if (!n) return undefined;
    const pts = n.p.roads[n.p.road].route.points;
    let i = 0; while (i < pts.length - 1 && pts[i].km < km) i++;
    return pts[i];
  }

  // Other roads

  private bent(p = this.planned) { return !!p?.points.some((x) => x.via); }
  /** Everything that decides the suggested roads. Two trips with the same key get the same suggestions. */
  private key() {
    const t = this.trip;
    return JSON.stringify([t.points.filter((p) => p && !p.via).map((p) => [p!.lat, p!.lon, p!.dwell, p!.chargeTo]), t.startSoC, t.arriveSoC, t.leaveAt, t.avoided, this.settings]);
  }
  /** Roads outside the plan on screen: the suggested ones next to the driver's own, or the other way around. */
  private others(): { p: Planned; i: number; road: Road; mine: boolean }[] {
    const p = this.planned, from = this.bent() ? this.base : this.mine;
    if (!p || !from || from.key !== this.key()) return [];
    const same = (r: Road) => p.roads.some((x) => Math.abs(x.km - r.km) < 0.3 && Math.abs(x.fastest.totalMinutes - r.fastest.totalMinutes) < 1);
    return from.p.roads.map((road, i) => ({ p: from.p, i, road, mine: from === this.mine })).filter((o) => !same(o.road) && (!o.mine || o.i === o.p.road)).slice(0, 3);
  }
  private roadName(r: Road, i: number, mine: boolean) { return mine ? (i && r.name === 'Best chargers' ? 'Your road, best chargers' : 'Your road') : shortRoad(r.name) || (i ? `Road ${i + 1}` : 'Direct'); }
  private figures(r: Road, mode = this.trip.mode) { const x = planOf(r, mode); return { km: r.km, minutes: x.totalMinutes, cost: x.totalCost + tollOf(r) }; }

  private peekGap(road: Road, plan: TripPlan): Gap { const was = this.planned!.roads[this.planned!.road], x = planOf(was, this.trip.mode); return minus({ km: road.km, minutes: plan.totalMinutes, cost: plan.totalCost }, { km: was.km, minutes: x.totalMinutes, cost: x.totalCost }); }

  /** Switches to a road that's already worked out, without planning again. */
  private adopt(i: number) {
    const o = this.others()[i], now = this.planned;
    if (!o || !now) return;
    this.undoList.push(JSON.stringify(this.trip)); this.redoList = [];
    if (!o.mine) this.mine = { key: this.key(), p: now, points: this.trip.points };
    this.trip = { ...this.trip, points: o.mine ? this.mine!.points : this.trip.points.filter((p) => !p?.via), road: o.i, pinned: [] };
    saveTrip(this.trip);
    this.ctl?.abort();
    this.closePop();
    this.busy = ''; this.problem = ''; this.tolled = undefined;
    if (!this.trip.leaveAt && Date.now() - o.p.leaveAt > 600_000) { void this.replan(); return; }
    this.ctl = new AbortController();
    this.planned = o.p; this.stale = false; o.p.road = o.i;
    this.paint();
    void this.tolls(o.p, this.ctl.signal);
  }

  /** Works out the suggested roads again when the trip was bent before they were known, as with a shared link. */
  private async compare(p: Planned, signal: AbortSignal) {
    const key = this.key();
    if (!this.bent(p)) { if (!this.trip.pinned.length) this.base = { key, p }; return; }
    try {
      if (this.base?.key !== key) {
        const b = await this.session.plan({ ...this.trip, road: -1, pinned: [], points: this.trip.points.filter((x) => !x?.via) }, this.settings, { signal });
        if (signal.aborted || this.planned !== p) return;
        this.base = { key, p: b };
        if (!this.peek) this.paint();
      }
      for (const { road } of this.others()) if (!road.tollCost) { await this.session.tolls(road, this.settings.tollTag, signal); if (signal.aborted || this.planned !== p) return; if (!this.peek) this.paint(); }
    } catch { /* the driver's own road still shows */ }
  }

  private async dots() {
    this.stations = await this.session.allStations(paysTeslaRate({ ...this.settings, vehicle: vehicleOf(this.settings) }));
    const s = this.settings, v = vehicleOf(s);
    this.map.setStations(this.stations, new Set(this.stations.filter((x) => carCanUse(x, v) && !this.trip.avoided.includes(x.id) && this.wanted(x) && fastEnough(x, s.minKW)).map((x) => x.id)));
  }
  /** Inside every limit but speed. */
  private wanted(x: Station) { const s = this.settings; return withinLimits(x, { networks: s.networks, maxPricePerKWh: s.maxPrice }) && !(s.skipDealers && x.dealer); }

  private paint(what: 'all' | 'peek' = 'all') {
    const n = this.now();
    this.sign(n);
    this.bar.show(n && { road: n.p.roads[n.p.road], plan: n.plan, points: n.p.points, blocks: n.blocks, leaveAt: n.p.leaveAt, options: n.p.options });
    if (n) {
      const tag = (r: Road, id: string): OtherRoad => ({ id, coords: r.coords, miles: distance(r.km, this.settings.miles), time: duration(planOf(r, this.trip.mode).totalMinutes) });
      // While something is held, the road as it was stays on the map to compare with.
      const lines = this.peek && this.planned ? [tag(this.planned.roads[this.planned.road], 'r')] : [...n.p.roads.flatMap((r, i) => (i === n.p.road ? [] : [tag(r, `r${i}`)])), ...this.others().map((o, i) => tag(o.road, `o${i}`))];
      if (lines.length && !this.peek) lines.unshift({ ...tag(n.p.roads[n.p.road], ''), chosen: true });
      this.shown = n.p.points; this.map.show(n.p.points, n.p.roads[n.p.road], n.plan, lines, !this.peek && !this.dragging);
      if (this.peek) this.map.tell(gapText(this.peekGap(n.p.roads[n.p.road], n.plan), this.settings.miles));
    }
    else { this.shown = this.trip.points.filter((p): p is TripPoint => !!p); this.map.clear(this.trip.points); }
    if (what === 'peek') return;
    this.ways(n);
    this.notes(n);
    this.list();
    const set = (id: string, off: boolean) => { $<HTMLButtonElement>(id).disabled = off; };
    set('undo', !this.undoList.length); set('redo', !this.redoList.length); set('send', !this.planned || this.stale);
    const pts = this.trip.points.filter((p): p is TripPoint => !!p);
    $('shorter').hidden = !(pts.length === this.trip.points.length && shorterOrder(pts, distanceKm));
    $('back').hidden = pts.length < 2;
    $('charger').hidden = !this.planned || this.stale;
    $('car').innerHTML = `${icon('car')}<span>${esc(vehicleOf(this.settings).name)}</span>`;
    const mine = ownUse(this.settings);
    $('car').title = `Plans use ${mine ? `your own ${this.settings.miles ? `${(1000 / mine / 1.609344).toFixed(1)} mi/kWh` : `${(mine / 10).toFixed(1)} kWh/100 km`}` : 'the rated figure'} for this car`;
  }

  private sign(n = this.now()) {
    const pts = this.trip.points.filter((p): p is TripPoint => !!p), to = this.trip.points.at(-1), from = this.trip.points[0];
    const leave = this.trip.leaveAt ? `${new Date(this.trip.leaveAt).toDateString() === new Date().toDateString() ? '' : `${Math.abs(this.trip.leaveAt - Date.now()) < 6 * 86_400_000 ? weekday(this.trip.leaveAt) : monthDay(this.trip.leaveAt)} `}${clock(this.trip.leaveAt)}` : 'Now';
    let body = `<h1>${esc(to?.name ?? 'Where to?')}</h1><p class="from">${from ? `from ${esc(from.name)}` : to ? 'Now pick where you start' : 'Pick two places and it finds the chargers'}</p>`;
    if (n) {
      const road = n.p.roads[n.p.road], end = n.blocks.at(-1)!, ms = n.p.leaveAt + end.to * 60_000, zone = zoneAt(road.zones, end.km1);
      const next = new Date(ms).toDateString() !== new Date(n.p.leaveAt).toDateString();
      const toll = this.peek ? 0 : tollOf(road), first = this.peek ? undefined : this.others().find((o) => !o.mine && o.i === o.p.road);
      const change = this.peek && this.planned ? `<p class="delta" role="status">${gapText(this.peekGap(road, n.plan), this.settings.miles)}</p>`
        : first ? `<p class="versus">${esc(gapWords(minus(this.figures(road), this.figures(first.road)), this.settings.miles, this.roadName(first.road, first.i, false)))}</p>` : '';
      const stops = n.plan.stops, charging = stops.reduce((t, x) => t + x.chargeMinutes, 0);
      const cell = (kind: string, name: string, value: string) => `<div class="${kind}"><dt>${name}</dt><dd>${value}</dd></div>`;
      // The drive is sky blue, charging gold and the battery green. White is left for where you're going and when you get there.
      body += `<dl>${cell('go', 'Total distance', distance(road.km, this.settings.miles))}${cell('go', 'Total time', duration(n.plan.totalMinutes))}${cell('there', 'Arrive', `${next ? `<small>${weekday(ms, zone)}</small> ` : ''}${clock(ms, zone)}`)}${cell('fill', stops.length > 1 ? `${stops.length} charges` : stops.length ? '1 charge' : 'Charges', stops.length ? duration(charging) : 'None')}${cell('fill', 'Charging cost', stops.length ? dollars(n.plan.totalCost) : 'None')}${cell('left', 'Battery left', pct(n.plan.arrivalSoC))}</dl>
        ${toll >= 0.5 ? `<p class="sum"><span>About ${about(toll)} in tolls</span>, ${about(n.plan.totalCost + toll)} for the whole trip</p>` : ''}${change}`;
    }
    if (this.busy && !this.peek) body += `<p class="busy" role="status">${esc(this.busy)}</p>`;
    $('sign').innerHTML = `<button type="button" class="exit" data-act="leave" aria-label="Leave ${leave}. Change the time."><small>LEAVE</small><b>${leave}</b></button><div class="face${pts.length < 2 ? ' blank' : ''}">${body}</div>`;
  }

  private ways(n: ReturnType<App['now']>) {
    const box = $('ways'), s = this.settings;
    const mode = this.trip.mode, tab = (m: Mode, facts = '') => `<button type="button" data-act="mode" data-mode="${m}" aria-pressed="${mode === m}"><b>${MODE_NAME[m]}</b>${facts}</button>`;
    const modes = (facts: (m: Mode) => string, word: string) => `<div class="modes" role="group" aria-label="What matters more">${MODES.map((m) => tab(m, facts(m))).join('')}</div>${word ? `<p class="hint plain">${word}</p>` : ''}`;
    if (!n) { this.side(); box.innerHTML = modes(() => '', MODE_WORDS[mode]) + this.avoidRow() + this.speedRow(); return; }
    const p = n.p, road = p.roads[p.road], best = suggest(p, mode, s), lean = mode === 'efficient';
    const facts = (m: Mode) => { const f = this.figures(this.roadFor(p, m), m); return `<span>${f.cost < 0.005 ? '' : `${tollOf(this.roadFor(p, m)) ? about(f.cost) : dollars(f.cost)}<br>`}${duration(f.minutes)}</span>`; };
    let word = '';
    if (lean) word = this.whyLean(p);
    else if (road.cheapest && road.pick) { const m = Math.round(road.pick.extraMinutes); word = `Cheapest saves ${dollars(road.pick.netSavings)}${m > 2 ? ` for ${duration(m)} more` : ''}${road.pick.extraKm > 1.6 ? `, after paying for the extra ${distance(road.pick.extraKm, s.miles)}` : ''}.`; }
    else if (road.fastest.stops.length) word = 'The fastest stops are already about the cheapest.';
    const rows = this.rows(p), cards = this.cards(p, rows);
    this.side(cards);
    // Others show how they differ from the efficient road when that's what was asked for, and from the one on screen otherwise.
    const from = lean ? best : road, now = this.figures(from);
    const roads = rows.length > 1 ? `<div class="roads" role="group" aria-label="Which road">${rows.map((x) => { const f = this.figures(x.r); return `<button type="button" data-act="${x.act}" data-i="${x.i}" aria-pressed="${x.on}"><b>${esc(x.name)}</b><span>${distance(f.km, s.miles)}, ${duration(f.minutes)}, ${tollOf(x.r) ? about(f.cost) : dollars(f.cost)}${x.r === from ? (lean ? '<small>Suggested</small>' : '') : `<small>${gapText(minus(f, now), s.miles)}</small>`}</span></button>`; }).join('')}</div>` : '';
    box.innerHTML = `${modes(facts, word)}${roads}${cards ? `<div class="sides">${profileHTML(cards.list, cards.scale, s.miles)}</div>` : ''}${this.hillsRow(road)}${this.avoidRow(road)}${this.speedRow()}`;
  }

  /** Every road there is to choose from. The efficient one leads when that's what was asked for. */
  private rows(p: Planned) {
    const own = this.bent(p), best = suggest(p, this.trip.mode, this.settings);
    const rows = [...p.roads.map((r, i) => ({ act: 'road' as 'road' | 'other', i, r, name: this.roadName(r, i, own), on: i === p.road })), ...this.others().map((o, i) => ({ act: 'other' as const, i, r: o.road, name: this.roadName(o.road, o.i, o.mine), on: false }))];
    return this.trip.mode === 'efficient' ? rows.sort((a, b) => +(b.r === best) - +(a.r === best)) : rows;
  }

  // The roads from the side

  private profiles = new WeakMap<Road, { step: number; p: Profile }>();
  private profile(r: Road, p: Planned, step: number): Profile {
    const k = this.profiles.get(r);
    if (k?.step === step) return k.p;
    const made = profileOf(r.route, energyModel(p.options), step);
    this.profiles.set(r, { step, p: made });
    return made;
  }
  private seen?: { list: ProfileCard[]; scale: Scale; roads: Road[] };
  /** Hills and energy of every road, drawn to one scale. They wait for the hills, so the picture doesn't change under you. */
  private cards(p: Planned, rows: ReturnType<App['rows']>) {
    if (!p.final) return undefined;
    const s = this.settings, step = stretch(Math.max(...rows.map((x) => x.r.km))), best = suggest(p, this.trip.mode, s);
    const list = rows.map((x): ProfileCard => { const f = this.figures(x.r); return { act: x.act, i: x.i, name: x.name, on: x.on, note: rows.length > 1 && x.r === best && this.trip.mode === 'efficient' ? 'Suggested' : undefined, kWh: x.r.score,
      facts: `${distance(f.km, s.miles)}, ${duration(f.minutes)}, ${tollOf(x.r) ? about(f.cost) : dollars(f.cost)}`, profile: this.profile(x.r, p, step), stops: planOf(x.r, this.trip.mode).stops.map((c) => c.routeKm) }; });
    return this.seen = { list, scale: scaleOf(list.map((c) => c.profile)), roads: rows.map((x) => x.r) };
  }
  private sideOpen = loadSide();
  /** Under the map on a computer. On a phone the same cards take the place of the list of roads. */
  private side(c?: { list: ProfileCard[]; scale: Scale }) {
    const box = $('profile');
    box.hidden = !c;
    if (!c) return;
    box.innerHTML = `<header><b>Hills and energy</b><button type="button" class="link" data-act="side" aria-expanded="${this.sideOpen}">${this.sideOpen ? 'Hide' : 'Show'}</button></header>${this.sideOpen ? `<div class="cards">${profileHTML(c.list, c.scale, this.settings.miles)}</div>` : ''}`;
  }
  /** Says what the road is like under the pointer, and shows the spot on the map. */
  private readSide(e: PointerEvent) {
    const strip = (e.target as HTMLElement).closest?.<HTMLElement>('.strip'), n = strip ? +strip.closest<HTMLElement>('[data-side]')!.dataset.side! : -1, c = this.seen?.list[n];
    document.querySelectorAll('.read').forEach((x) => { if (x.parentElement !== strip) x.remove(); });
    if (!strip || !c) { if (this.reading) { this.reading = false; this.map.point(); } return; }
    const box = strip.getBoundingClientRect(), km = ((e.clientX - box.left) / box.width) * this.seen!.scale.km;
    const read = strip.querySelector<HTMLElement>('.read') ?? strip.appendChild(Object.assign(document.createElement('span'), { className: 'read' }));
    read.hidden = km > c.profile.km || km < 0;
    if (read.hidden) { this.map.point(); return; }
    this.reading = true;
    read.style.left = `${e.clientX - box.left}px`; read.classList.toggle('right', e.clientX - box.left > box.width / 2);
    read.innerHTML = `<b>${esc(spotText(spotOn(c.profile, km), km, this.settings.miles))}</b>`;
    const pts = this.seen!.roads[n].route.points;
    this.map.point(pts.find((x) => x.km >= km) ?? pts[pts.length - 1]);
  }
  private reading = false;

  /** The road that tapping a choice shows. Between Cheapest and Fastest, a road picked by hand stays. */
  private roadFor(p: Planned, m: Mode): Road { return m === this.trip.mode || (this.trip.road >= 0 && m !== 'efficient' && this.trip.mode !== 'efficient') ? p.roads[p.road] : suggest(p, m, this.settings); }

  /** Why Efficient suggests the road it does. */
  private whyLean(p: Planned): string {
    if (this.calming.get(p) === 'asking') return 'Checking a road without highways too…';
    const road = p.roads[p.road], base = suggest(p, 'fastest', this.settings);
    if (!p.final || road !== suggest(p, 'efficient', this.settings)) return '';
    if (road === base || !base.score) return ALREADY;
    const pace = (r: Road) => (r.km / r.fastest.driveMinutes) * 60, up = (r: Road) => hillsOf(r.route)?.total.up ?? 0;
    return whyEfficient({ saves: (1 - road.score / base.score) * 100, minutes: road.fastest.totalMinutes - base.fastest.totalMinutes, climbM: up(road) - up(base), kmh: pace(road) - pace(base), share: road.km / base.km - 1 }, duration);
  }

  /** What the road climbs and drops, beside the colors that show where on the map. */
  private hillsRow(road: Road): string {
    const h = hillsOf(road.route), miles = this.settings.miles;
    if (!h) return '';
    if (h.total.up < MIN_HILL_M && h.total.down < MIN_HILL_M) return '<p class="hint plain">Flat all the way.</p>';
    return `<p class="hills"><span><i class="up"></i>Up ${height(h.total.up, miles)}</span><span><i class="down"></i>Down ${height(h.total.down, miles)}</span>${h.steepest === undefined ? '' : `<small>Steepest ${Math.round(Math.abs(h.steepest))}% ${h.steepest > 0 ? 'up' : 'down'}</small>`}</p>`;
  }

  private speedRow() { const k = this.settings.minKW; return `<div class="speed"><p><span>Charger speed, kW</span><b>${k ? speedText(k) : 'Any'}</b></p>${speedPicker(k, 'data-act="speed"')}</div>`; }

  private avoidRow(road?: Planned['roads'][number]) {
    const a = this.settings.avoid, km = road?.tolls?.reduce((x, t) => x + t.km, 0) ?? 0;
    const chip = (k: keyof typeof a, name: string) => `<button type="button" class="${k}" data-act="avoid" data-k="${k}" aria-pressed="${a[k]}">${a[k] ? 'No ' : ''}${a[k] ? name.toLowerCase() : name}</button>`;
    let word = '';
    if (road && this.planned?.final && !this.peek) {
      const far = (x: number) => distance(x, this.settings.miles), other = this.planned.roads.some((r) => r !== road && r.left && r.left.tolls < 0.3 && a.tolls);
      const say: string[] = [];
      if (km > 0.3) {
        const e = road.tollCost, t = this.tolled, tag = this.settings.tollTag;
        const list = e?.parts.filter((p, k) => !k || p.cost >= 0.5).slice(0, 4).map((p) => `${esc(p.name)} ${about(p.cost)}`).join(', ');
        const cost = e && e.total >= 0.5 ? `About ${about(e.total)} in tolls ${tag ? 'with a toll tag' : 'billed by mail'}: ${list}${e.parts.length > 4 ? ' and more' : ''}. It’s an estimate from published rates${e.rough ? ', and part of it uses a typical rate' : ''}.` : `${far(km)} of toll road: ${road.tolls!.slice(0, 3).map((x) => esc(x.name)).join(', ')}.`;
        const round = road.plain ? '' : a.tolls ? (other ? ' That’s the least without a long way around. The longer road above has none.' : ' Skipping it too would be a very long way around.')
          : t === 'none' ? ' There’s no way around it.' : t ? ` Avoiding ${t.left > 0.3 ? 'most of it' : 'it'} ${t.minutes > 1 ? `adds ${duration(t.minutes)}` : 'takes about as long'}${Math.abs(t.cost) > 0.5 ? ` and ${t.cost > 0 ? 'costs' : 'saves'} about ${about(Math.abs(t.cost))}` : ''}.` : '';
        say.push(`<p class="hint toll"><i></i><span>${cost}${round}</span></p>`);
      } else if (road.tolls) say.push('<p class="hint plain">No toll roads on this one.</p>');
      else if (!this.checking) say.push('<p class="hint plain">Couldn’t check this road for tolls.</p>');
      else say.push('<p class="hint plain">Checking for tolls</p>');
      if (a.highways && road.left) say.push(`<p class="hint plain">${road.left.highways > 1.6 ? `${far(road.left.highways)} of highway is still in it, the least it could find.` : 'No highways on this one.'}</p>`);
      if (a.ferries && road.left) say.push(`<p class="hint plain">${road.left.ferries > 0.1 ? 'It still takes a ferry, since no road goes there.' : 'No ferries on this one.'}</p>`);
      word = say.join('');
    }
    return `<div class="avoid"><span>Avoid</span>${chip('tolls', 'Tolls')}${chip('highways', 'Highways')}${chip('ferries', 'Ferries')}</div>${word}`;
  }

  private notes(n: ReturnType<App['now']>) {
    const out: string[] = [];
    const warn = (t: string, act = '') => out.push(`<li>${icon('warn')}<span>${esc(t)}${act}</span></li>`);
    if (this.problem) warn(this.problem, this.adapter ? ` <button type="button" class="link" data-act="adapter">I have a ${this.adapter === 'CCS1' ? 'CCS' : this.adapter} adapter</button>` : ' <button type="button" class="link" data-act="again">Try again</button>');
    if (n && !this.problem) {
      const asked = n.p.options.minKW, road = n.p.roads[n.p.road];
      if (asked && road.usedKW != null && !road.cautions.some((c) => c.kind === 'limits')) warn(slowerNote(asked, road.usedKW, n.p.roads.some((r) => r.usedKW == null), n.p.speedDetourKm ? distance(n.p.speedDetourKm, this.settings.miles) : ''));
      for (const m of road.missed) warn(m.teslaOnly ? `${m.name} only charges Teslas, so it’s left out.` : `Couldn’t fit a charge at ${m.name}, so it’s left out.`, ` <button type="button" class="link" data-act="auto" data-id="${m.id}">Forget it</button>`);
      for (const t of n.p.notes) warn(t);
      for (const c of [...n.p.roads[n.p.road].cautions, ...planCautions(n.plan, n.p.options)]) warn(c.text);
      const fed = n.p.feedDate ? new Date(n.p.feedDate).getTime() : 0;
      if (fed && Date.now() - fed > OLD_FEED_MS && !this.env.preview) warn(`These prices are from ${monthDay(fed)}. The nightly update hasn’t come through since, so check the price before you plug in.`);
    }
    if (this.trip.avoided.length) out.push(`<li class="plain"><span>Skipping ${this.trip.avoided.length === 1 ? '1 charger' : `${this.trip.avoided.length} chargers`}. <button type="button" class="link" data-act="unskip">Allow ${this.trip.avoided.length === 1 ? 'it' : 'them'} again</button></span></li>`);
    $('notes').innerHTML = out.join('');
  }

  private listDirty = false;
  private list(force = false) {
    const box = $('list');
    if (box.classList.contains('sorting')) return;
    if (!force && box.contains(document.activeElement) && document.activeElement!.matches('.search input')) { this.listDirty = true; return; }
    this.listDirty = false;
    const n = this.planned && !this.stale ? { plan: planOf(this.planned.roads[this.planned.road], this.trip.mode) } : undefined;
    const blocks = n ? timeline(this.planned!.roads[this.planned!.road], n.plan, this.planned!.points, this.planned!.options) : [];
    const active = document.activeElement as HTMLElement | null, was = active && box.contains(active) ? { act: active.dataset.act, i: active.dataset.i, id: active.dataset.id, stop: active.dataset.stop } : undefined;
    box.innerHTML = listHTML({ trip: this.trip, settings: this.settings, planned: n ? this.planned : undefined, plan: n?.plan, blocks, open: this.openStops, editing: this.editing, nearby: this.nearby });
    box.querySelectorAll<HTMLElement>('[data-search]').forEach((slot) => {
      const i = +slot.dataset.search!, p = this.trip.points[i], first = i === 0, last = i === this.trip.points.length - 1;
      slot.replaceWith(searchBox({
        services: this.env.services, value: p?.name, here: first, label: first ? 'Start' : last ? 'Destination' : 'Stop on the way', placeholder: first ? 'Start from' : last ? 'Where to?' : 'Stop on the way',
        near: () => {
          const other = this.trip.points.find((x, k) => x && k !== i) ?? loadRecents()[0];
          return other && { lat: other.lat, lon: other.lon, also: [...(p ? [p] : []), ...this.trip.points.filter((x) => !!x), ...loadRecents()].map(({ lat, lon }) => ({ lat, lon })) };
        },
        pick: (place) => { this.editing = undefined; addRecent(place); this.fitNext = true; this.change((t) => { t.points[i] = point(place, p ? { dwell: p.dwell, chargeTo: p.chargeTo } : {}); }, true); this.nextEmpty(); },
        cancel: p ? () => { if (this.editing === p.key) { this.editing = undefined; this.list(true); } } : undefined,
      }));
    });
    if (this.editing) box.querySelector<HTMLInputElement>('.search input')?.focus();
    else if (was?.act) box.querySelector<HTMLElement>(`[data-act="${was.act}"]${was.i ? `[data-i="${was.i}"]` : ''}${was.id ? `[data-id="${was.id}"]` : ''}${was.stop ? `[data-stop="${was.stop}"]` : ''}`)?.focus({ preventScroll: true });
  }
  private nextEmpty() { const i = this.trip.points.indexOf(null); if (i >= 0) $('list').querySelector<HTMLInputElement>('.search input')?.focus(); }

  // Changing the trip

  change(f: (t: Trip) => void, force = false) {
    this.undoList.push(JSON.stringify(this.trip)); if (this.undoList.length > 60) this.undoList.shift();
    this.redoList = [];
    this.trip = JSON.parse(JSON.stringify(this.trip));
    f(this.trip);
    this.settle(force);
  }
  private step(from: string[], to: string[]) { const t = from.pop(); if (!t) return; to.push(JSON.stringify(this.trip)); this.trip = JSON.parse(t); this.fitNext = true; this.settle(true); }
  private settle(force = false) {
    this.peek = undefined; this.want = undefined;
    saveTrip(this.trip);
    this.closePop();
    void this.replan();
    if (force) this.list(true);
  }

  async replan() {
    this.ctl?.abort();
    const ctl = this.ctl = new AbortController(), fresh = () => this.ctl === ctl && !ctl.signal.aborted;
    this.problem = ''; this.adapter = undefined; this.tolled = undefined;
    if (this.trip.points.filter(Boolean).length < 2) { this.planned = undefined; this.stale = false; this.busy = ''; this.paint(); return; }
    this.stale = true; this.busy = 'Finding the road';
    this.paint();
    const take = (p: Planned) => {
      // A choice switched while this was loading counts too.
      this.aim(p);
      this.planned = p; this.stale = false; this.problem = '';
      if (!this.peek) this.paint();
      // After painting, since the trip bar takes some of the map's height the first time.
      if (this.fitNext) { this.fitNext = false; this.map.fit(p.roads.flatMap((r) => [r.coords[0], ...r.coords.filter((_, i) => i % 40 === 0), r.coords.at(-1)!])); }
    };
    try {
      const p = await this.session.plan(this.trip, this.settings, { signal: ctl.signal, draft: (d) => { if (fresh()) take(d); }, status: (t) => { if (fresh()) { this.busy = t; if (!this.peek) this.sign(); } } });
      if (!fresh()) return;
      this.busy = ''; this.checking = !!this.env.services.tolls; take(p);
      const comparing = this.compare(p, ctl.signal), lean = this.trip.mode === 'efficient';
      if (lean) await this.calm(p, ctl.signal);
      await this.tolls(p, ctl.signal);
      await this.calm(p, ctl.signal);
      await comparing;
    } catch (e) {
      if (!fresh()) return;
      this.busy = ''; this.planned = undefined; this.stale = false;
      this.problem = e instanceof Error && e.message && e.name !== 'TypeError' ? e.message : 'The road service didn’t answer. Check your connection.';
      if (!(e instanceof NoWayError) && !(e as Error).name?.startsWith('Route')) console.error(e);
      if (e instanceof NoWayError) this.adapter = e.adapter;
      this.paint();
      if (e instanceof NoWayError && e.road) this.map.gap(e.road.coords, e.road.reachKm);
    }
  }

  /** Puts the road on screen that the trip asks for: the one picked by hand, or the one its choice suggests. */
  private aim(p: Planned) { showRoad(p, this.trip.road >= 0 ? p.roads[this.trip.road] : undefined, this.trip.mode, this.settings); }

  private calming = new WeakMap<Planned, 'asking' | 'done'>();
  /** Looks for a road without highways too, since those are often the ones that use the least energy. */
  private async calm(p: Planned, signal: AbortSignal) {
    if (this.calming.has(p) || !p.final || this.planned !== p) return;
    const show = () => { if (!signal.aborted && this.planned === p && !this.peek) this.paint(); };
    this.calming.set(p, 'asking');
    if (this.trip.mode === 'efficient') show();
    try {
      p.calm = await this.session.withoutHighways(this.trip, this.settings, p, signal);
      if (p.calm) this.aim(p);
    } catch { /* the usual roads are enough */ }
    if (signal.aborted) { this.calming.delete(p); return; }
    this.calming.set(p, 'done');
    show();
    if (p.calm && p.roads.includes(p.calm)) { await this.session.tolls(p.calm, this.settings.tollTag, signal); show(); }
  }

  /**
   * Tolls come after the plan: which stretches, about what they cost, and what going around would take. The road on
   * screen goes first, then the others, so they compare fairly. When the planner picks the road, tolls can change its mind.
   */
  private async tolls(p: Planned, signal: AbortSignal) {
    if (!this.env.services.tolls) return;
    const s = this.settings, gone = () => signal.aborted || this.planned !== p, show = () => { if (!this.peek) this.paint(); };
    try {
      this.checking = true;
      for (const r of [p.roads[p.road], ...p.roads.filter((_, i) => i !== p.road)]) {
        if (!r.tolls || !r.tollCost) { await this.session.tolls(r, s.tollTag, signal); if (gone()) return; show(); }
      }
    } finally { if (this.planned === p) this.checking = false; }
    if (this.trip.road < 0 && p.roads.every((r) => r.tolls)) {
      const was = p.road;
      this.aim(p);
      if (was !== p.road) show();
    }
    const road = p.roads[p.road];
    if (!road.tolls?.length || s.avoid.tolls || road.tolls.reduce((a, t) => a + t.km, 0) < 0.3) { show(); return; }
    try {
      const other = await this.session.plan({ ...this.trip, road: -1 }, { ...s, avoid: { ...s.avoid, tolls: true } }, { signal });
      if (gone() || other.roads[other.road].plain) return;
      const a = planOf(road, this.trip.mode), r = other.roads[other.road], b = planOf(r, this.trip.mode);
      const left = (await this.session.tolls(r, s.tollTag, signal))?.reduce((x, t) => x + t.km, 0) ?? 0, had = road.tolls.reduce((x, t) => x + t.km, 0);
      this.tolled = left > had * 0.8 ? 'none' : { left, minutes: b.totalMinutes - a.totalMinutes, km: r.km - road.km, cost: b.totalCost + tollOf(r) - a.totalCost - tollOf(road) };
      if (!this.peek && !gone()) this.ways(this.now());
    } catch { /* the toll line still names the roads */ }
  }
  private checking = false;

  // While something is held

  private want?: Trip;
  private peeking = false;
  /** Plans what the trip would be at this moment of a drag. Skips to the newest when the answers fall behind. */
  private async tryOut(t: Trip) {
    this.want = t;
    if (this.peeking) return;
    this.peeking = true;
    try {
      while (this.want) {
        const next: Trip = this.want; this.want = undefined;
        try { const p = await this.session.plan(next, this.settings, { quick: true }); if (this.dragging) { this.peek = p; this.paint('peek'); } } catch { /* no way through here, so keep the last one */ }
      }
    } finally { this.peeking = false; }
  }
  private dragging = false;
  private hold() { this.dragging = true; this.closePop(); }
  private letGo() { this.dragging = false; this.want = undefined; this.peek = undefined; this.map.sketch([]); }

  private slotOf(p: TripPoint) { return this.trip.points.findIndex((x) => x?.key === p.key); }

  private bend(leg: number, at: LatLon, done: boolean) {
    const a = this.shown[leg], b = this.shown[leg + 1];
    if (!a || !b) return;
    const via = (name: string, detail = '') => point({ name, detail, ...at }, { via: true });
    if (!done) { this.hold(); this.map.sketch([a, at, b]); const i = this.slotOf(b); void this.tryOut({ ...this.trip, road: -1, points: [...this.trip.points.slice(0, i), via('Here'), ...this.trip.points.slice(i)] }); return; }
    this.letGo();
    const p = via('the point you dragged');
    this.change((t) => { t.points.splice(this.slotOf(b), 0, p); t.road = -1; });
    void this.nameLater(p.key, at);
  }

  private movePoint(i: number, at: LatLon, done: boolean) {
    const p = this.shown[i];
    if (!p) return;
    const k = this.slotOf(p);
    if (!done) { this.hold(); this.map.sketch([this.shown[i - 1], at, this.shown[i + 1]].filter(Boolean) as LatLon[]); void this.tryOut({ ...this.trip, road: -1, points: this.trip.points.map((x, j) => (j === k ? { ...p, ...at } : x)) }); return; }
    this.letGo();
    this.change((t) => { t.points[k] = { ...p, name: p.via ? 'the point you dragged' : 'Dropped pin', detail: '', ...at }; t.road = -1; });
    void this.nameLater(p.key, at);
  }

  /** Puts a street or town name on a dropped pin once it's known, without counting as a change. */
  private async nameLater(key: string, at: LatLon) {
    const n = await this.env.services.nameOf(at).catch(() => undefined);
    const p = this.trip.points.find((x) => x?.key === key), q = this.planned?.points.find((x) => x.key === key);
    if (!n || !p) return;
    p.name = n.name; p.detail = n.detail;
    if (q) { q.name = n.name; q.detail = n.detail; }
    saveTrip(this.trip);
    this.sign(); this.list();
  }

  private setCharge(i: number, soc: number, done: boolean) {
    const id = this.planned && planOf(this.planned.roads[this.planned.road], this.trip.mode).stops[i]?.charger.id;
    if (id == null) return;
    const pinned = [...this.trip.pinned.filter((p) => p.id !== id), { id, departSoC: soc }];
    if (!done) { this.hold(); void this.tryOut({ ...this.trip, pinned }); return; }
    this.letGo();
    this.change((t) => { t.pinned = pinned; });
  }

  private onRoad(s: Station) { return !!this.planned?.roads[this.planned.road].nearby.some((c) => c.id === s.id); }
  /** Makes a charger part of the trip. One that's far from the road gets the road bent to it. */
  private use(t: Trip, s: Station) {
    t.pinned = [...t.pinned.filter((p) => p.id !== s.id), { id: s.id }];
    t.avoided = t.avoided.filter((x) => x !== s.id);
    if (this.onRoad(s)) return;
    const p = point({ name: s.name, detail: s.city, lat: s.lat, lon: s.lon }, { via: true });
    t.points.splice(bestIndex(p, t.points, distanceKm), 0, p); t.road = -1;
  }
  private swap(from: number, to: Station) { this.change((t) => { t.pinned = t.pinned.filter((p) => p.id !== from); t.avoided = [...new Set([...t.avoided, from])]; this.use(t, to); }); this.openStops.delete(from); }

  private showStop(id: number | undefined) {
    if (id == null) return;
    this.openStops.add(id); this.list(true);
    $('list').querySelector(`[data-charge="${id}"]`)?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  // Small windows over the map

  private popFor = 0;
  private closePop() { this.popFor++; const p = $('pop'); p.hidden = true; p.innerHTML = ''; }
  private pop(html: string, xy: { x: number; y: number }, acts: Record<string, () => void>) {
    const p = $('pop'), box = p.parentElement!;
    p.innerHTML = html; p.hidden = false;
    const w = p.offsetWidth, h = p.offsetHeight, above = xy.y > h + 24;
    p.style.left = `${Math.min(Math.max(xy.x - w / 2, 8), box.clientWidth - w - 8)}px`;
    p.style.top = `${Math.min(Math.max(above ? xy.y - h - 12 : xy.y + 14, 8), Math.max(8, box.clientHeight - h - 8))}px`;
    p.onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-do]'); if (!b) return; const f = acts[b.dataset.do!]; this.closePop(); f?.(); };
  }

  private chargerPop(s: Station) {
    const v = vehicleOf(this.settings), at = this.map.map!.project([s.lon, s.lat]);
    const pinned = this.trip.pinned.some((p) => p.id === s.id), ready = this.trip.points.filter(Boolean).length > 1, most = siteKW(v, s);
    const unsure = teslaSiteOpen(s, isTeslaCar(v)) === 'unconfirmed' ? '<p class="hint">Tesla hasn’t confirmed this site takes other cars.</p>' : '';
    this.pop(`<b>${esc(s.name)}</b><small>${esc([s.network, s.city].filter(Boolean).join(', '))}</small><p>${rateText(s.price)}${s.price.source === 'estimate' ? ' (typical)' : ''}, ${powerText(s)}, ${s.stalls} stall${s.stalls === 1 ? '' : 's'}</p>${most < s.kw && !s.kwIsGuess ? `<p>Your car takes about ${Math.round(most)} kW there.</p>` : ''}${unsure}<div class="acts">${ready ? `<button type="button" data-do="${pinned ? 'drop' : 'use'}">${pinned ? 'Don’t stop here' : 'Charge here'}</button>` : ''}<button type="button" data-do="close">Close</button></div>`, at,
      { use: () => { this.openStops.add(s.id); this.change((t) => this.use(t, s)); }, drop: () => this.skip(s.id) });
  }

  private skip(id: number) { this.change((t) => { t.pinned = t.pinned.filter((p) => p.id !== id); t.avoided = [...new Set([...t.avoided, id])]; }); void this.dots(); }

  /** Chargers along the road on screen, to add one by speed. */
  private async addCharger() {
    const n = this.now();
    if (!n) return;
    const s = this.settings, planned = new Set(n.plan.stops.map((x) => x.charger.id));
    const c = await pickCharger({ chargers: n.p.roads[n.p.road].nearby.filter((x) => this.wanted(x) || planned.has(x.id)), minKW: s.minKW, miles: s.miles, inTrip: planned,
      chosen: new Set(this.trip.pinned.map((p) => p.id)), limits: !!(s.networks.length || s.maxPrice) });
    if (c) { this.openStops.add(c.id); this.change((t) => this.use(t, c)); }
  }

  private async spotPop(at: LatLon, xy: { x: number; y: number }) {
    if (!$('pop').hidden) { this.closePop(); return; }
    const mine = ++this.popFor;
    let place: Place = { name: 'This spot', detail: '', ...at };
    const draw = () => this.pop(`<b>${esc(place.name)}</b>${place.detail ? `<small>${esc(place.detail)}</small>` : ''}<div class="acts">${this.trip.points[0] && this.trip.points.at(-1) ? '<button type="button" data-do="stop">Add as a stop</button>' : ''}<button type="button" data-do="from">Start here</button><button type="button" data-do="to">Go here</button></div>`, xy, {
      stop: () => this.addStop(place), from: () => this.change((t) => { t.points[0] = point(place); t.road = -1; }, true), to: () => this.change((t) => { t.points[t.points.length - 1] = point(place); t.road = -1; }, true),
    });
    draw();
    const n = await this.env.services.nameOf(at).catch(() => undefined);
    if (n && mine === this.popFor && !$('pop').hidden) { place = { ...n, ...at }; draw(); }
  }

  private addStop(place: Place) { this.change((t) => { const p = point(place); t.points.splice(bestIndex(p, t.points, distanceKm), 0, p); t.road = -1; }, true); }

  // Clicks, keys and drags in the panel

  private wire() {
    const list = $('list'), rows = () => [...list.querySelectorAll<HTMLElement>('[data-row]')];
    const pts = (order: number[]) => order.map((i) => this.trip.points[i]);
    sortable(list, {
      rows, start: () => this.hold(),
      order: (o) => { const p = pts(o); this.map.sketch(p.filter(Boolean) as TripPoint[]); if (p.filter(Boolean).length > 1) void this.tryOut({ ...this.trip, points: p, road: -1 }); },
      drop: (o, to) => { const p = pts(o); const key = p[to]?.key; this.letGo(); this.change((t) => { t.points = tidy(p); t.road = -1; }, true); const at = this.trip.points.findIndex((x) => x?.key === key); if (key) list.querySelector(`[data-row="${at}"]`)?.scrollIntoView({ block: 'nearest' }); },
      cancel: () => { this.letGo(); this.paint(); },
    });
    list.addEventListener('keydown', (e) => {
      const g = (e.target as HTMLElement).closest<HTMLElement>('[data-act=grip]');
      if (!g || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const from = +g.dataset.i!, to = from + (e.key === 'ArrowUp' ? -1 : 1);
      if (to < 0 || to >= this.trip.points.length) return;
      this.change((t) => { t.points = tidy(moved(t.points, from, to)); t.road = -1; }, true);
      list.querySelector<HTMLElement>(`[data-act=grip][data-i="${to}"]`)?.focus();
    });
    list.addEventListener('focusout', () => setTimeout(() => { if (this.listDirty) this.list(); }, 150));
    document.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]'); if (b && b.tagName === 'BUTTON') this.act(b); });
    document.addEventListener('pointermove', (e) => { if (!this.dragging) this.readSide(e); });
    document.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement, a = t.dataset?.act, i = +(t.dataset?.i ?? 0);
      const v = Math.min(Math.max(Math.round(+t.value) || 0, +(t.min || 0)), +(t.max || 1e9));
      if (a === 'start') this.change((x) => { x.startSoC = v; });
      else if (a === 'arrive') this.change((x) => { x.arriveSoC = v; });
      else if (a === 'dwell') this.change((x) => { x.points[i]!.dwell = +t.value; });
      else if (a === 'charge-here') this.change((x) => { x.points[i]!.chargeTo = +t.value || undefined; });
    });
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.closePop();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !(e.target as HTMLElement).matches?.('input,select') && !document.querySelector('dialog')) { e.preventDefault(); if (e.shiftKey) this.step(this.redoList, this.undoList); else this.step(this.undoList, this.redoList); }
    });
    this.map.map?.on('movestart', () => this.closePop());
  }

  private act(b: HTMLElement) {
    const i = +(b.dataset.i ?? -1), id = +(b.dataset.id ?? 0), stop = +(b.dataset.stop ?? -1);
    switch (b.dataset.act) {
      case 'edit': this.editing = this.trip.points[i]!.key; this.list(true); break;
      case 'remove': this.fitNext = true; this.change((t) => { if (t.points.length > 2) t.points.splice(i, 1); else t.points[i] = null; t.road = -1; t.points = tidy(t.points); }, true); break;
      case 'open': if (this.openStops.has(id)) this.openStops.delete(id); else this.openStops.add(id); this.list(true); break;
      case 'less': case 'more': { const s = this.now()?.plan.stops[stop]; if (s) this.setCharge(stop, Math.min(100, Math.max(Math.ceil(s.arriveSoC + 2), Math.round((s.departSoC + (b.dataset.act === 'more' ? 5 : -5)) / 5) * 5)), true); break; }
      case 'auto': this.change((t) => { t.pinned = t.pinned.filter((p) => p.id !== id); }); break;
      case 'keep': this.change((t) => { t.pinned = [...t.pinned, { id }]; }); break;
      case 'skip': this.skip(id); break;
      case 'unskip': this.change((t) => { t.avoided = []; }); void this.dots(); break;
      case 'see': { const s = this.now()?.plan.stops.find((x) => x.charger.id === id); if (s) { this.map.flyTo(s.charger); if (matchMedia('(max-width: 860px)').matches) $('map').scrollIntoView({ behavior: 'smooth' }); } break; }
      case 'food': void this.food(id); break;
      // Going to Efficient or back from it takes the road that choice suggests. Cheapest and Fastest keep one picked by hand.
      case 'mode': this.change2((t) => { const m = b.dataset.mode as Mode; if (m === 'efficient' || t.mode === 'efficient') t.road = -1; t.mode = m; }); break;
      case 'road': this.change2((t) => { t.road = i; }); break;
      case 'other': this.adopt(i); break;
      case 'avoid': { const k = b.dataset.k as keyof Settings['avoid']; this.fitNext = true; this.trip.road = -1; this.set({ ...this.settings, avoid: { ...this.settings.avoid, [k]: !this.settings.avoid[k] } }); break; }
      case 'speed': { const k = +b.dataset.kw!; if (k === this.settings.minKW) break; this.fitNext = true; this.trip.road = -1; this.set({ ...this.settings, minKW: k }); break; }
      case 'charger': void this.addCharger(); break;
      case 'side': this.sideOpen = !this.sideOpen; saveSide(this.sideOpen); this.side(this.seen); document.querySelector<HTMLElement>('[data-act=side]')?.focus(); break;
      case 'leave': void pickLeave(this.trip.leaveAt).then((t) => { if (t !== undefined && t !== this.trip.leaveAt) this.change((x) => { x.leaveAt = t; }); }); break;
      case 'options': void editSettings(this.settings).then((s) => { if (s) this.set(s); }); break;
      case 'adapter': { const v = vehicleOf(this.settings); if (this.adapter) this.set({ ...this.settings, port: { ...this.settings.port, [v.id]: { port: v.port, adapters: [...v.adapters, this.adapter] } } }); break; }
      case 'again': void this.replan(); break;
      case 'undo': this.step(this.undoList, this.redoList); break;
      case 'redo': this.step(this.redoList, this.undoList); break;
      case 'add': this.change((t) => { t.points.splice(t.points.length - 1, 0, null); }, true); $('list').querySelectorAll<HTMLInputElement>('.place.stop .search input').forEach((x) => x.focus()); break;
      case 'shorter': this.fitNext = true; this.change((t) => { t.points = shorterOrder(t.points as TripPoint[], distanceKm) ?? t.points; t.road = -1; }, true); break;
      case 'back': this.fitNext = true; this.change((t) => { t.points.reverse(); t.road = -1; t.pinned = []; }, true); break;
      case 'new': this.fitNext = true; this.openStops.clear(); this.change((t) => { const n = newTrip(this.settings.startWith); Object.assign(t, n, { startSoC: t.startSoC, arriveSoC: t.arriveSoC }); }, true); this.nextEmpty(); break;
      case 'send': { const n = this.now(), r = n?.p.roads[n.p.road], a = this.settings.avoid; if (n && r) sendTrip(navStops(n.p.points, r, n.plan), { ...a, highways: a.highways || !!r.calm }, this.env.shareable ? `${location.origin}${location.pathname}#t=${encodeTrip(this.trip, this.settings)}` : undefined, !r.calm && !this.bent(n.p) && r !== suggest(n.p, 'fastest', this.settings)); break; }
    }
  }

  /** A change between plans that are already worked out, so nothing is looked up again. */
  private change2(f: (t: Trip) => void) {
    this.undoList.push(JSON.stringify(this.trip)); this.redoList = [];
    this.trip = { ...this.trip };
    f(this.trip); saveTrip(this.trip);
    const p = this.planned;
    if (!p) { this.paint(); return; }
    this.aim(p);
    if (this.base && this.base.p !== p) showRoad(this.base.p, undefined, this.trip.mode, this.settings);
    this.tolled = undefined; this.paint();
    if (p.final && this.ctl) { if (this.trip.mode === 'efficient') void this.calm(p, this.ctl.signal); void this.tolls(p, this.ctl.signal); }
  }

  private set(s: Settings) {
    if (s.startWith !== this.settings.startWith && !this.planned) { this.trip = { ...this.trip, mode: s.startWith }; saveTrip(this.trip); }
    this.settings = s; saveSettings(s); void this.dots(); void this.replan();
  }

  private async food(id: number) {
    const s = this.now()?.plan.stops.find((x) => x.charger.id === id)?.charger;
    if (!s) return;
    if (!this.env.services.amenities) { this.nearby.set(id, 'failed'); this.list(true); return; }
    this.nearby.set(id, 'asking'); this.list(true);
    try { this.nearby.set(id, await this.env.services.amenities(s)); } catch { this.nearby.set(id, 'failed'); }
    this.list();
  }
}

/** The ends of a trip are real places. One that only shaped the road becomes a stop when it lands on an end. */
export function tidy(points: (TripPoint | null)[]): (TripPoint | null)[] {
  return points.map((p, i) => (p && (i === 0 || i === points.length - 1) && (p.via || p.dwell || p.chargeTo) ? { ...p, via: undefined, dwell: 0, chargeTo: undefined } : p));
}

const MODE_WORDS: Record<Mode, string> = {
  cheapest: 'The road and the chargers that cost the least, when they’re worth the extra time.', fastest: 'The quickest road and the quickest charging stops.',
  efficient: 'The road that uses the least energy: flatter, slower and steadier. Never much longer than the fastest one.',
};
const shortRoad = (name: string) => name.split(/[;,]/)[0].trim().slice(0, 22);
export { KM_PER_MILE };
