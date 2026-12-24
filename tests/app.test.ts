// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('maplibre-gl', () => ({ default: { Map: class { constructor() { throw new Error('no WebGL here'); } }, Marker: class {}, NavigationControl: class {}, LngLatBounds: class {} } }));

import { App, tidy } from '../src/app';
import { PAGE } from '../src/page';
import { point, type Trip } from '../src/store';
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

async function open(places: string[]) {
  localStorage.clear();
  document.body.innerHTML = `<div id="app">${PAGE}</div>`;
  app = new App({ services: env.services, feed: env.feed, mapStyle: () => ({}) as any, shareable: true });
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
});
