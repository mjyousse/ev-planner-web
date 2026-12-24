import type { TripPlan } from '../engine/planner';
import type { TripOptions } from '../engine/trip';
import { clock, duration, esc, weekday } from '../format';
import type { Road } from '../session';
import type { TripPoint } from '../store';
import { minutesTo, socAfter, zoneAt, type Block } from '../timeline';

export interface BarTrip { road: Road; plan: TripPlan; points: TripPoint[]; blocks: Block[]; leaveAt: number; options: TripOptions }
export interface BarEvents {
  hover(km: number | undefined): void;
  open(stop: number): void;
  /** The end of a charge is being dragged to a new battery level. */
  charge(stop: number, soc: number, done: boolean): void;
}

/** The whole trip to scale by time: dark is driving, green is charging, blue is a stay. Pull the end of a charge to change it. */
export class TripBar {
  private t?: BarTrip;
  private holding = false;
  private total = 1;
  constructor(private box: HTMLElement, private on: BarEvents) {
    new ResizeObserver(() => { if (!this.holding) this.draw(); }).observe(box);
    box.addEventListener('pointermove', (e) => { if (!this.holding && this.t) { const r = this.lane()?.getBoundingClientRect(); if (r) { const m = ((e.clientX - r.left) / r.width) * this.total; this.cursor(m); this.on.hover(this.kmAt(m)); } } });
    box.addEventListener('pointerleave', () => { if (!this.holding) { this.cursor(undefined); this.on.hover(undefined); } });
    box.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-stop]'); if (b && !this.moved) this.on.open(+b.dataset.stop!); });
    box.addEventListener('pointerdown', (e) => this.pull(e));
    box.addEventListener('keydown', (e) => {
      const h = (e.target as HTMLElement).closest<HTMLElement>('[data-pull]');
      if (!h || !this.t || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      const i = +h.dataset.pull!, s = this.t.plan.stops[i];
      this.on.charge(i, Math.min(100, Math.max(Math.ceil(s.arriveSoC + 2), Math.round(s.departSoC) + (e.key === 'ArrowRight' ? 5 : -5))), true);
    });
  }
  private moved = false;
  private lane() { return this.box.querySelector<HTMLElement>('.lane'); }

  show(t: BarTrip | undefined) { this.t = t; if (!this.holding) this.draw(); }

  private kmAt(minute: number): number {
    const b = this.t!.blocks.find((x) => minute <= x.to) ?? this.t!.blocks.at(-1)!;
    return b.to > b.from ? b.km0 + (b.km1 - b.km0) * Math.min(Math.max((minute - b.from) / (b.to - b.from), 0), 1) : b.km0;
  }
  /** Where the car is at a spot on the road, for the cursor when the map is hovered. */
  atKm(km: number | undefined) {
    if (km == null || !this.t) return this.cursor(undefined);
    const b = this.t.blocks.find((x) => x.kind === 'drive' && km <= x.km1 + 1e-6);
    if (b) this.cursor(b.from + (b.to - b.from) * (b.km1 > b.km0 ? (km - b.km0) / (b.km1 - b.km0) : 0));
  }
  private cursor(minute: number | undefined) {
    const c = this.box.querySelector<HTMLElement>('.cursor');
    if (!c || !this.t) return;
    c.hidden = minute == null || minute < 0 || minute > this.total;
    if (c.hidden || minute == null) return;
    const km = this.kmAt(minute), b = this.t.blocks.find((x) => minute <= x.to) ?? this.t.blocks.at(-1)!;
    const f = b.to > b.from ? (minute - b.from) / (b.to - b.from) : 0;
    c.style.left = `${(minute / this.total) * 100}%`;
    const span = c.firstElementChild as HTMLElement;
    span.textContent = `${clock(this.t.leaveAt + minute * 60_000, zoneAt(this.t.road.zones, km))}, ${Math.round(b.socFrom + (b.socTo - b.socFrom) * f)}% battery`;
    c.classList.toggle('right', minute / this.total > 0.75);
  }

  private draw() {
    const t = this.t;
    if (!t) { this.box.innerHTML = ''; this.box.hidden = true; return; }
    this.box.hidden = false;
    this.total = Math.max(t.blocks.at(-1)?.to ?? 1, 1);
    const x = (m: number) => ((m / this.total) * 100).toFixed(3), width = this.box.clientWidth - 32 || 600;
    const at = (m: number, km: number) => t.leaveAt + m * 60_000;
    const when = (m: number, km: number) => clock(at(m, km), zoneAt(t.road.zones, km));
    // Labels from most to least useful; one that would sit on another is left out.
    const taken: [number, number][] = [];
    const labels: string[] = [];
    const label = (m: number, text: string, cls = '', align = 0.5) => {
      const w = text.length * 6.6 + 8, px = (m / this.total) * width, a = Math.min(Math.max(px - w * align, 0), width - w);
      if (taken.some(([p, q]) => a < q && a + w > p)) return;
      taken.push([a, a + w]);
      labels.push(`<span class="${cls}" style="left:${a.toFixed(1)}px">${esc(text)}</span>`);
    };
    const end = t.blocks.at(-1)!;
    const days = new Date(at(this.total, 0)).toDateString() !== new Date(t.leaveAt).toDateString();
    label(0, when(0, 0), 'end', 0);
    label(this.total, `${days ? `${weekday(at(this.total, end.km1), zoneAt(t.road.zones, end.km1))} ` : ''}${when(this.total, end.km1)}`, 'end', 1);
    for (const b of t.blocks) if (b.kind === 'charge') label(b.from, when(b.from, b.km0));
    for (const b of t.blocks) if (b.kind === 'stay') label(b.from, when(b.from, b.km0), 'stay');
    const tolls = t.road.tolls ? tollSpans(t.road, t.blocks) : [];
    const night = nights(t.leaveAt, this.total);
    this.box.innerHTML = `<div class="lane" role="group" aria-label="Your trip by the clock">
      ${night.map(([a, b]) => `<i class="night" style="left:${x(a)}%;width:${x(b - a)}%"></i>`).join('')}
      ${t.blocks.map((b) => {
        const pos = `left:${x(b.from)}%;width:${x(Math.max(b.to - b.from, 0))}%`;
        if (b.kind === 'drive') return `<i class="drive" style="${pos}"></i>`;
        if (b.kind === 'stay') return `<i class="stay" style="${pos}" title="${esc(t.points[b.point!].name)}, ${duration(b.to - b.from)}"></i>`;
        const s = t.plan.stops[b.stop!];
        return `<button type="button" class="charge" style="${pos}" data-stop="${b.stop}" aria-label="Charge ${b.stop! + 1} at ${esc(s.charger.name)}, ${duration(s.chargeMinutes)}, to ${Math.round(s.departSoC)}%">${((b.to - b.from) / this.total) * width > 15 + (b.stop! > 8 ? 7 : 0) ? `<b>${b.stop! + 1}</b>` : ''}</button>
          <span class="pull" role="slider" tabindex="0" data-pull="${b.stop}" style="left:${x(b.to)}%" aria-label="Charge ${b.stop! + 1} up to" aria-valuemin="${Math.ceil(s.arriveSoC)}" aria-valuemax="100" aria-valuenow="${Math.round(s.departSoC)}" aria-valuetext="${Math.round(s.departSoC)}%"></span>`;
      }).join('')}
      ${tolls.map(([a, b]) => `<i class="toll" style="left:${x(a)}%;width:${x(b - a)}%"></i>`).join('')}
      <div class="cursor" hidden><span></span></div></div><div class="ticks">${labels.join('')}</div>`;
  }

  private pull(e: PointerEvent) {
    const h = (e.target as HTMLElement).closest<HTMLElement>('[data-pull]');
    const t = this.t;
    if (!h || !t || e.button > 0) return;
    e.preventDefault();
    h.focus({ preventScroll: true });
    const i = +h.dataset.pull!, s = t.plan.stops[i], b = t.blocks.find((x) => x.stop === i && x.kind === 'charge')!;
    const block = this.box.querySelector<HTMLElement>(`[data-stop="${i}"]`)!, x0 = e.clientX, perPx = this.total / this.lane()!.clientWidth;
    let soc = Math.round(s.departSoC);
    this.holding = true; this.moved = false;
    const c = this.box.querySelector<HTMLElement>('.cursor')!;
    const move = (p: PointerEvent) => {
      if (Math.abs(p.clientX - x0) > 3) this.moved = true;
      const want = s.chargeMinutes + (p.clientX - x0) * perPx;
      const next = socAfter(s, want, t.options), minutes = minutesTo(s, next, t.options), to = b.from + minutes + (b.to - b.from - s.chargeMinutes);
      block.style.width = `${((to - b.from) / this.total) * 100}%`; h.style.left = c.style.left = `${(to / this.total) * 100}%`;
      c.hidden = false; c.firstElementChild!.textContent = `Charge to ${next}%, ${duration(minutes)}`; c.classList.toggle('right', to / this.total > 0.75);
      if (next !== soc) { soc = next; this.on.charge(i, soc, false); }
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      this.holding = false; c.hidden = true;
      if (this.moved && soc !== Math.round(s.departSoC)) this.on.charge(i, soc, true); else this.draw();
      setTimeout(() => { this.moved = false; }, 50);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  }
}

/** Rough night, 7 PM to 6:30 AM on the clock where you start. Enough to see which driving is in the dark. */
export function nights(leaveAt: number, total: number): [number, number][] {
  const out: [number, number][] = [];
  const d = new Date(leaveAt); d.setHours(0, 0, 0, 0);
  for (let day = -1; day <= total / 1440 + 1; day++) {
    const base = new Date(d); base.setDate(d.getDate() + day);
    const a = (base.setHours(19, 0) - leaveAt) / 60_000, next = new Date(d); next.setDate(d.getDate() + day + 1);
    const b = (next.setHours(6, 30) - leaveAt) / 60_000;
    if (b > 0 && a < total) out.push([Math.max(a, 0), Math.min(b, total)]);
  }
  return out;
}

/** Toll stretches as minutes on the bar. */
export function tollSpans(road: Road, blocks: Block[]): [number, number][] {
  const spans: [number, number][] = [];
  const pts = road.route.points;
  for (const [km0, km1] of road.tollKm ?? []) for (const b of blocks) {
    if (b.kind !== 'drive' || b.km1 <= km0 || b.km0 >= km1 || b.km1 <= b.km0) continue;
    const at = (km: number) => b.from + ((b.to - b.from) * (Math.min(Math.max(km, b.km0), b.km1) - b.km0)) / (b.km1 - b.km0);
    spans.push([at(km0), at(km1)]);
  }
  return pts.length ? spans : [];
}
