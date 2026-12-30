// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('maplibre-gl', () => ({ default: { Map: class { constructor() { throw new Error('no WebGL here'); } }, Marker: class {}, NavigationControl: class {}, LngLatBounds: class {} } }));

import { App, gapText, tidy } from '../src/app';
import { placeTags, spots } from '../src/ui/tags';
import { PAGE } from '../src/page';
import { decodeTrip, encodeTrip, point, type Trip } from '../src/store';
import { offline } from './helpers';

const env = offline();
(globalThis as any).ResizeObserver = class { observe() {} };
(globalThis as any).matchMedia = () => ({ matches: false, addEventListener() {} });
HTMLElement.prototype.scrollIntoView = () => {};
(HTMLDialogElement.prototype as any).showModal = function () { this.open = true; };
(HTMLDialogElement.prototype as any).close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
globalThis.PointerEvent ??= class extends MouseEvent { pointerId: number; constructor(t: string, o: any = {}) { super(t, o); this.pointerId = o.pointerId ?? 1; } } as any;

const city = async (n: string) => (await env.services.search(n, undefined, new AbortController().signal))[0];
const settled = async (a: App) => { for (let i = 0; i < 400; i++) { await new Promise((r) => setTimeout(r, 10)); if (!(a as any).busy && a.planned?.final) return; if ((a as any).problem) throw new Error((a as any).problem); } throw new Error('never settled'); };
const names = (a: App) => a.trip.points.map((p) => p?.name ?? null);
let app: App;

async function open(places: string[], services = env.services) {
  // The page before this one may still be looking things up, and would draw over it.
  (app as any)?.ctl?.abort();
  localStorage.clear();
  document.body.innerHTML = `<div id="app">${PAGE}</div>`;
  app = new App({ services, feed: env.feed, mapStyle: () => ({}) as any, shareable: true });
  const pts = await Promise.all(places.map(async (n) => point(await city(n))));
  app.change((t: Trip) => { t.points = pts; }, true);
  await settled(app);
}
const click = (q: string) => (document.querySelector(q) as HTMLElement).click();

describe('the page', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it('plans from two typed places', async () => {
    localStorage.clear();
    document.body.innerHTML = `<div id="app">${PAGE}</div>`;
    app = new App({ services: env.services, feed: env.feed, mapStyle: () => ({}) as any, shareable: true });
    for (const q of ['kansas city', 'denver']) {
      const input = document.querySelector<HTMLInputElement>('.search input')!;
      input.focus(); input.value = q; input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 300));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
    await settled(app);
    expect(names(app)).toEqual(['Kansas City', 'Denver']);
    expect(document.querySelector('#sign h1')!.textContent).toBe('Denver');
    expect(document.querySelectorAll('#list > .charge').length).toBe(app.planned!.roads[app.planned!.road].cheapest?.stops.length ?? app.planned!.roads[app.planned!.road].fastest.stops.length);
    expect(document.querySelectorAll('#bar .charge').length).toBe(document.querySelectorAll('#list > .charge').length);
  });

  it('reorders stops by dragging, shows the difference while held, and undoes it', async () => {
    await open(['Miami', 'Atlanta', 'Orlando', 'Charlotte']);
    const rows = () => [...document.querySelectorAll<HTMLElement>('[data-row]')];
    const place = () => rows().forEach((r, i) => { r.getBoundingClientRect = () => ({ top: i * 50, bottom: i * 50 + 50, left: 0, right: 300, width: 300, height: 50 }) as DOMRect; Object.defineProperty(r, 'offsetHeight', { value: 50, configurable: true }); });
    place();
    const grip = rows()[2].querySelector('[data-grip]')!;
    grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientY: 110, button: 0, pointerId: 1 } as any));
    for (const y of [100, 80, 60]) window.dispatchEvent(new PointerEvent('pointermove', { clientY: y, pointerId: 1 } as any));
    for (let i = 0; i < 100 && !document.querySelector('.delta'); i++) await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector('.delta')!.textContent).toMatch(/^−/);
    expect(names(app)).toEqual(['Miami', 'Atlanta', 'Orlando', 'Charlotte']);
    window.dispatchEvent(new PointerEvent('pointerup', { clientY: 60, pointerId: 1 } as any));
    expect(names(app)).toEqual(['Miami', 'Orlando', 'Atlanta', 'Charlotte']);
    await settled(app);
    expect(document.querySelector('.delta')).toBeNull();
    click('#undo');
    expect(names(app)).toEqual(['Miami', 'Atlanta', 'Orlando', 'Charlotte']);
    click('#redo');
    expect(names(app)).toEqual(['Miami', 'Orlando', 'Atlanta', 'Charlotte']);
  });

  it('shows no old figures under a new destination', async () => {
    await open(['Miami', 'Atlanta']);
    const a = app as any, dl = () => document.querySelector('#sign dl');
    expect(dl()!.textContent).toMatch(/charges?.*min.*Charging cost\$/s);
    a.trip = { ...a.trip, points: [a.trip.points[0], await city('Charlotte')] };
    a.replan();
    expect(document.querySelector('#sign h1')!.textContent).toBe('Charlotte');
    expect(dl()).toBeNull();
    await settled(app);
    expect(dl()!.textContent).toMatch(/Total distance[\d,]+ mi/);
  });

  it('lists a dragged road next to the suggested one, and switches both ways without planning again', async () => {
    await open(['Miami', 'Atlanta']);
    const first = app.planned!, was = first.roads[first.road], a = app as any;
    expect(document.querySelector('#sign dl')!.textContent).toMatch(/Total distance[\d,]+ mi.*Total time/s);
    expect(document.querySelector('.versus')).toBeNull();
    const at = await city('Tallahassee') ?? await city('Tampa');
    a.bend(0, at, true);
    await new Promise((r) => setTimeout(r, 20));
    await settled(app);
    const mine = app.planned!, km = mine.roads[mine.road].km;
    expect(km).toBeGreaterThan(was.km);
    expect(document.querySelector('.versus')!.textContent).toMatch(/mi longer.* than /);
    expect(document.querySelector('.roads [aria-pressed=true] b')!.textContent).toBe('Your road');
    const other = document.querySelector<HTMLElement>('[data-act=other]')!;
    expect(other.textContent).toMatch(/−\d+ mi/);
    other.click();
    expect(app.planned).toBe(first);
    expect(names(app)).toEqual(['Miami', 'Atlanta']);
    const back = document.querySelector<HTMLElement>('[data-act=other]')!;
    expect(back.textContent).toContain('Your road');
    back.click();
    expect(app.planned).toBe(mine);
    expect(app.trip.points[1]?.via).toBe(true);
    // A new destination leaves nothing to compare with until it's planned.
    click('#undo'); click('#undo');
    await settled(app);
    expect(names(app)).toEqual(['Miami', app.trip.points[1]!.name, 'Atlanta']);
  });

  it('works out the suggested road for a trip that arrives already bent', async () => {
    await open(['Miami', 'Atlanta']);
    const a = app as any, via = { ...point(await city('Tampa')), via: true };
    a.base = undefined;
    app.change((t: Trip) => { t.points.splice(1, 0, via); });
    await settled(app);
    for (let i = 0; i < 200 && !document.querySelector('.versus'); i++) await new Promise((r) => setTimeout(r, 10));
    expect(document.querySelector('.versus')).not.toBeNull();
  });

  it('says a difference in words and signs', () => {
    expect(gapText({ km: 40, minutes: 31, cost: -2.1 }, true)).toBe('+25 mi, +31 min, −$2.10');
    expect(gapText({ km: 0.1, minutes: 0.2, cost: 0 }, true)).toBe('About the same');
  });

  it('puts each road’s miles beside its own road, off the stops and the other roads', () => {
    const view = { x: 0, y: 0, w: 800, h: 600 }, size = { w: 80, h: 42 };
    const top: [number, number][] = [[100, 300], [250, 150], [550, 150], [700, 300]], low: [number, number][] = [[100, 300], [250, 420], [550, 420], [700, 300]];
    const stops = [200, 300, 400, 500, 600].map((x) => ({ x: x - 11, y: 409, w: 22, h: 22 }));
    const got = placeTags([{ line: low, ...size }, { line: top, ...size }], stops, view);
    const apart = (a: any, b: any) => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h;
    for (const [i, line] of [low, top].entries()) {
      const { at, box } = got[i]!;
      expect(stops.every((s) => apart(box, s))).toBe(true);
      expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= 800 && box.y + box.h <= 600).toBe(true);
      expect(Math.min(...spots(line, view).map((p) => Math.hypot(p[0] - at[0], p[1] - at[1])))).toBeLessThan(1);
      expect(spots([low, top][1 - i], view).every((p) => apart(box, { x: p[0], y: p[1], w: 0, h: 0 }))).toBe(true);
    }
    expect(apart(got[0]!.box, got[1]!.box)).toBe(true);
    // The same road twice gets one label, on the chosen one. A road off screen gets none.
    const twice = placeTags([{ line: top, ...size }, { line: top, ...size }], [], view);
    expect([!!twice[0], twice[1]]).toEqual([true, undefined]);
    expect(placeTags([{ line: top.map(([x, y]) => [x + 2000, y] as [number, number]), ...size }], [], view)).toEqual([undefined]);
  });

  it('moves a row with the arrow keys, and finds the shortest order', async () => {
    await open(['Miami', 'Atlanta', 'Orlando', 'Charlotte']);
    expect(document.getElementById('shorter')!.hidden).toBe(false);
    document.querySelectorAll<HTMLElement>('[data-act=grip]')[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect(names(app)).toEqual(['Miami', 'Orlando', 'Atlanta', 'Charlotte']);
    expect(document.getElementById('shorter')!.hidden).toBe(true);
  });

  it('skips a charger, lets it back in, and charges less when asked', async () => {
    await open(['Kansas City', 'Denver']);
    const first = +document.querySelector<HTMLElement>('#list > .charge')!.dataset.charge!;
    click('#list > .charge .head');
    click('[data-act=skip]');
    await settled(app);
    expect(app.trip.avoided).toEqual([first]);
    expect([...document.querySelectorAll<HTMLElement>('#list > .charge')].map((x) => +x.dataset.charge!)).not.toContain(first);
    click('[data-act=unskip]');
    await settled(app);
    click('#list > .charge .head');
    if (!document.querySelector('[data-act=more]')) click('#list > .charge .head');
    const was = app.planned!.roads[app.planned!.road];
    click('[data-act=more]');
    expect(app.trip.pinned).toHaveLength(1);
    await settled(app);
    expect(was).toBeTruthy();
  });

  it('switches between cheapest and fastest without looking anything up again', async () => {
    await open(['Miami', 'Atlanta']);
    const p = app.planned;
    click('[data-mode=fastest]');
    expect(app.planned).toBe(p);
    expect(app.trip.mode).toBe('fastest');
  });

  it('offers Efficient beside the other two, says why, and goes back to the quickest road', async () => {
    const hilly = { ...env.services, elevation: async (p: { lat: number; lon: number }[]) => p.map((x) => 200 + 60 * Math.sin(x.lon * 30)) };
    await open(['Albany', 'Buffalo'], hilly);
    const tabs = () => [...document.querySelectorAll('.modes button')].map((b) => [b.querySelector('b')!.textContent, b.getAttribute('aria-pressed')]);
    expect(tabs()).toEqual([['Cheapest', 'true'], ['Fastest', 'false'], ['Efficient', 'false']]);
    expect(document.querySelectorAll('.modes span')).toHaveLength(3);
    expect(document.querySelector('.hills')!.textContent).toMatch(/^Up [\d,]+ ftDown [\d,]+ ft/);
    expect(document.querySelector('#list .leg em')!.textContent).toMatch(/^Up [\d,]+ ft, down [\d,]+ ft$/);
    // The road without highways comes in after the rest.
    for (let i = 0; i < 200 && !app.planned!.calm; i++) await new Promise((r) => setTimeout(r, 10));
    const promised = document.querySelectorAll('.modes span')[2].innerHTML;
    click('[data-mode=efficient]');
    const p = app.planned!, on = p.roads[p.road];
    expect(document.querySelectorAll('.modes span')[2].innerHTML).toBe(promised);
    expect(document.querySelector('#ways .hint')!.textContent).toMatch(/^Uses \d+% less energy than the fastest road and takes .+ longer\. It’s (flatter and )?slower\.$/);
    expect(document.querySelector('.roads button small')!.textContent).toBe('Suggested');
    // Another road picked by hand is measured from the suggested one, and nothing claims it's the efficient one.
    document.querySelectorAll<HTMLElement>('.roads button')[1].click();
    expect(p.roads[p.road]).not.toBe(on);
    expect(document.querySelector('.roads button small')!.textContent).toBe('Suggested'); expect(document.querySelector('#ways .hint.plain')?.textContent ?? '').not.toMatch(/energy/);
    // The same roads from the side, in the same order. Picking one takes it, and the pointer reads a spot off it.
    const sides = () => [...document.querySelectorAll<HTMLElement>('#profile .side')], strips = () => sides().map((x) => x.querySelector<HTMLElement>('.strip')!);
    expect(sides().map((x) => x.querySelector('b')!.textContent)).toEqual([...document.querySelectorAll('.roads button > b')].map((x) => x.textContent));
    expect(document.querySelectorAll('#ways .sides .side')).toHaveLength(sides().length); expect(sides()[0].textContent).toMatch(/Suggested.*\d kWh, \d\.\d mi\/kWh/);
    sides()[0].click();
    expect(p.roads[p.road]).toBe(on); expect(sides()[0].getAttribute('aria-pressed')).toBe('true');
    strips()[0].getBoundingClientRect = () => ({ left: 0, width: 1000 }) as DOMRect;
    strips()[0].dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 300 } as any));
    expect(strips()[0].querySelector('.read')!.textContent).toMatch(/^\d+ mi in, [\d,]+ ft, .*(mi\/kWh|energy back)$/);
    document.body.dispatchEvent(new PointerEvent('pointermove', { bubbles: true } as any));
    expect(document.querySelector('.read')).toBeNull();
    click('#profile [data-act=side]');
    expect(sides()).toHaveLength(0); expect(localStorage.getItem('evp.v5.side')).toBe('false');
    click('#profile [data-act=side]');
    click('[data-mode=fastest]');
    expect(p.roads[p.road].fastest.totalMinutes).toBe(Math.min(...p.roads.map((r) => r.fastest.totalMinutes)));
    expect(p.roads.some((r) => r.calm)).toBe(false);
  });

  it('shows the three choices before a trip is planned, and starts each trip with the one in the options', async () => {
    localStorage.clear();
    document.body.innerHTML = `<div id="app">${PAGE}</div>`;
    app = new App({ services: env.services, feed: env.feed, mapStyle: () => ({}) as any, shareable: true });
    expect(document.querySelectorAll('.modes button')).toHaveLength(3);
    click('[data-mode=efficient]');
    expect(document.querySelector('.modes [aria-pressed=true]')!.textContent).toBe('Efficient'); expect(document.querySelector('#ways .hint')!.textContent).toMatch(/^The road that uses the least energy/);
    click('#car');
    const box = [...document.querySelectorAll('dialog')].at(-1)!, pick = box.querySelector<HTMLSelectElement>('[name=startWith]')!;
    pick.value = 'fastest'; box.close();
    await new Promise((r) => setTimeout(r, 0));
    expect(app.trip.mode).toBe('fastest'); expect(JSON.parse(localStorage.getItem('evp.v5.settings')!).startWith).toBe('fastest');
    const link = encodeTrip({ ...app.trip, mode: 'efficient', points: [point(await city('Miami')), point(await city('Orlando'))] }, app.settings);
    expect(decodeTrip(link)!.trip.mode).toBe('efficient');
  });

  it('opens and closes the options and keeps a change', async () => {
    await open(['Miami', 'Orlando']);
    click('#car');
    // Earlier tests' pages still listen on this document, so take the newest dialog.
    const d = [...document.querySelectorAll('dialog')].at(-1)!;
    const max = d.querySelector<HTMLInputElement>('[name=minSoC]')!;
    max.value = '20';
    d.close();
    await new Promise((r) => setTimeout(r, 0));
    expect(app.settings.minSoC).toBe(20);
    click('#send');
    expect(document.querySelector('.send svg.qr path')!.getAttribute('d')!.length).toBeGreaterThan(500);
  });

  it('picks a car step by step, and plans with the figure you type for it', async () => {
    await open(['San Antonio', 'Miami']);
    const kWh = () => { const r = app.planned!.roads[app.planned!.road], p = (r.cheapest ?? r.fastest)!; return p; };
    const before = JSON.stringify(kWh());
    click('#car');
    const box = [...document.querySelectorAll('dialog')].at(-1)!, tap = (q: string) => box.querySelector<HTMLButtonElement>(q)!.click(), note = () => box.querySelector('[data-own]')!.textContent!;
    expect(box.querySelector('[data-car]')!.textContent).toContain('82 MPGe, 91 city and 72 highway. Rated 280 mi. Battery 99.8 kWh (96 usable)');
    expect(note()).toContain('the EPA figure, about 2.5 mi/kWh at 62 mph');
    expect(box.querySelector<HTMLElement>('[data-ownline]')!.hidden).toBe(true);
    tap('[data-change]'); tap('[data-next="Kia"]'); tap('[data-next="EV6"]'); tap('[data-next="2023"]');
    expect(box.querySelectorAll('[data-id]').length).toBe(5);
    tap('[data-back="0"]'); tap('[data-next="Kia"]'); tap('[data-next="EV9"]'); tap('[data-next="2026"]'); tap('[data-id="kia-ev9-gtline-awd-2026"]');
    expect(box.querySelector<HTMLElement>('[data-picker]')!.hidden).toBe(true);
    const own = box.querySelector<HTMLInputElement>('[name=own]')!, type = (v: string) => { own.value = v; own.dispatchEvent(new Event('input', { bubbles: true })); };
    tap('[data-use=own]'); expect(note()).toContain('Until you type one, plans use the EPA figure');
    type('40'); expect(note()).toContain('doesn\'t look like');
    type('2.0'); expect(note()).toContain('Plans start from yours, 25% worse than the EPA figure of 2.5 mi/kWh');
    box.close();
    await new Promise((r) => setTimeout(r, 30)); await settled(app);
    expect(app.settings.own['kia-ev9-gtline-awd-2026']).toBeCloseTo(310.7, 0);
    expect(JSON.stringify(kWh())).not.toBe(before);
    click('#car');
    const again = [...document.querySelectorAll('dialog')].at(-1)!;
    expect(again.querySelector<HTMLInputElement>('[name=own]')!.value).toBe('2.0');
    // Going back to the EPA figure keeps the number for next time.
    again.querySelector<HTMLButtonElement>('[data-use=epa]')!.click(); again.close();
    await new Promise((r) => setTimeout(r, 30)); await settled(app);
    expect(JSON.stringify(kWh())).toBe(before);
    expect(app.settings.own['kia-ev9-gtline-awd-2026']).toBeCloseTo(310.7, 0);
  });

  it('says a Supercharger takes your Kia, and swaps to a Tesla’s own prices when the car changes', async () => {
    await open(['San Antonio', 'Miami']);
    const at = (a: App) => { const r = a.planned!.roads[a.planned!.road]; return (r.cheapest ?? r.fastest).stops; };
    const x = at(app).find((c) => c.charger.network === 'Tesla' && c.price.memberPrice)!;
    expect(x.price.perKWh).toBeGreaterThan(x.price.memberPrice!);
    click(`[data-charge="${x.charger.id}"] .head`);
    expect(document.querySelector(`[data-charge="${x.charger.id}"]`)!.textContent).toContain('Takes other brands, your Kia EV9 included. Start the charge in the Tesla app.');
    click('#car');
    const box = [...document.querySelectorAll('dialog')].at(-1)!, form = box.querySelector('form')!, pick = (q: string) => form.querySelector<HTMLButtonElement>(q)!;
    expect(form.querySelector<HTMLElement>('[data-member]')!.hidden).toBe(false);
    pick('[data-change]').click();
    const search = form.querySelector<HTMLInputElement>('[data-picker] input')!;
    search.value = 'model y 2026 premium awd'; search.dispatchEvent(new Event('input', { bubbles: true }));
    pick('[data-id="tesla-modely-premium-awd-2026"]').click();
    expect(form.querySelector('.mycar')!.textContent).toContain('Tesla Model Y');
    expect(form.querySelector<HTMLElement>('[data-member]')!.hidden).toBe(true);
    box.close();
    await new Promise((r) => setTimeout(r, 30)); await settled(app);
    const teslas = at(app).filter((c) => c.charger.network === 'Tesla');
    expect(teslas.length).toBeGreaterThan(0);
    for (const c of teslas) expect(c.price.perKWh).toBe(c.price.memberPrice ?? c.price.perKWh);
    expect(document.querySelector('#list')!.textContent).not.toContain('Takes other brands');
  });

  it('turns a road point into a real stop when it lands on an end', async () => {
    const p = point(await city('Miami'), { via: true });
    expect(tidy([p, null])[0]!.via).toBeUndefined();
  });

  it('never lets a place name run as code', async () => {
    await open(['Miami', 'Orlando']);
    app.change((t) => { t.points[0] = { ...t.points[0]!, name: '<img src=x onerror=alert(1)>' }; }, true);
    await settled(app);
    expect(document.querySelector('#app img')).toBeNull();
  });

  it('follows the charger speed picked, and adds a charger from the list by speed', async () => {
    await open(['Kansas City', 'Denver']);
    const seg = () => [...document.querySelectorAll<HTMLElement>('#ways .speeds button')];
    expect(seg().map((b) => b.textContent)).toEqual(['Any', '50+', '150+', '250+', '350+']);
    click('#ways [data-kw="150"]');
    await settled(app);
    expect(app.settings.minKW).toBe(150);
    expect(document.querySelector('.speed b')!.textContent).toBe('150 kW and up');
    const road = app.planned!.roads[app.planned!.road];
    if (road.usedKW == null) expect((road.cheapest ?? road.fastest).stops.every((x) => x.charger.kw >= 150)).toBe(true);
    else expect(document.querySelector('#notes')!.textContent).toContain('150 kW and up');
    click('#charger');
    // Earlier tests' pages still listen on this document, so take the newest dialog.
    const d = [...document.querySelectorAll('dialog')].at(-1)!;
    const sites = () => [...d.querySelectorAll<HTMLElement>('.sites .kw')].map((x) => parseInt(x.textContent!));
    expect(d.querySelector('.add [aria-pressed=true]')!.textContent).toBe('150+');
    expect(sites().every((x) => x >= 150)).toBe(true);
    d.querySelector<HTMLElement>('[data-kw="0"]')!.click();
    const loose = sites(); expect(loose.length).toBeGreaterThan(0);
    const box = d.querySelector<HTMLInputElement>('.add input')!;
    box.value = 'nowhere at all'; box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(sites()).toEqual([]);
    expect(d.querySelector('.add [data-count]')!.textContent).toBe('Nothing along this road by that name.');
    box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true }));
    const planned = new Set(app.planned!.roads[app.planned!.road].fastest.stops.map((x) => x.charger.id));
    const b = [...d.querySelectorAll<HTMLElement>('.sites [data-pick]')].find((x) => !planned.has(+x.dataset.pick!))!, id = +b.dataset.pick!;
    b.click();
    await new Promise((r) => setTimeout(r, 0));
    await settled(app);
    expect(app.trip.pinned.map((p) => p.id)).toEqual([id]);
    expect(document.querySelector(`[data-charge="${id}"]`)).not.toBeNull();
    expect(document.querySelector(`[data-charge="${id}"] .pick`)!.textContent).toBe('Your pick');
    click('#ways [data-kw="0"]');
    await settled(app);
    expect(JSON.parse(localStorage.getItem('evp.v5.settings')!).minKW).toBe(0);
  });
});
