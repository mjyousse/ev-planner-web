// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

/** Just enough of the map library to run the page's own map code: a flat map with no drawing. */
vi.mock('maplibre-gl', () => {
  class Map {
    on2: Record<string, ((e?: unknown) => void)[]> = {}; sources: Record<string, { data?: any; setData(d: any): void }> = {}; zoom = 5; layers: any[] = [];
    touchZoomRotate = { disableRotation() {} };
    constructor(public o: any) {}
    on(e: string, a: any, b?: any) { (this.on2[e] ??= []).push(b ?? a); } once(e: string, f: any) { this.on(e, f); }
    fire(e: string, x: unknown = {}) { this.on2[e]?.forEach((f) => f(x)); }
    swaps: any[] = []; setStyle(_: any, how: any) { this.swaps.push(how); this.sources = {}; this.layers = []; }
    addControl(c: any) { const el = c.onAdd?.(); if (el) this.o.container.append(el); } addSource(id: string) { const s = { data: undefined as any, setData(d: any) { s.data = d; } }; this.sources[id] = s; } getSource(id: string) { return this.sources[id]; }
    addLayer(l: any) { this.layers.push(l); } getLayer(id: string) { return this.layers.find((l) => l.id === id); } setPaintProperty() {} getStyle() { return { glyphs: 'x' }; }
    getZoom() { return this.zoom; } getContainer() { return this.o.container; } resize() {} fitBounds() {} getBounds() { return { contains: () => true, getSouth: () => 0, getNorth: () => 1, getWest: () => 0, getEast: () => 1 }; }
    project(c: any) { const [x, y] = Array.isArray(c) ? c : [c.lng ?? c.lon, c.lat]; return { x: (x + 100) * 100, y: (40 - y) * 100 }; } unproject([x, y]: number[]) { return { lng: x / 100 - 100, lat: 40 - y / 100 }; }
  }
  class Marker {
    el: HTMLElement; at: any; off: number[] = [0, 0];
    constructor(o: any) { this.el = o.element; } setLngLat(a: any) { this.at = a; return this; } getLngLat() { return this.at; } addTo(m: any) { m.getContainer().append(this.el); (this.el as any).marker = this; return this; }
    remove() { this.el.remove(); } on() { return this; } getElement() { return this.el; } setOffset(o: number[]) { this.off = o; return this; }
  }
  return { default: { Map, Marker, NavigationControl: class {}, LngLatBounds: class { extend() {} } } };
});

import { MapView } from '../src/ui/map';

it('labels every road, chosen one in its own color, and keeps stop numbers small while a long trip is on screen', () => {
  (globalThis as any).matchMedia = () => ({ matches: false, addEventListener() {} });
  const box = document.createElement('div');
  document.body.append(box);
  box.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { value: 80, configurable: true }); Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { value: 44, configurable: true });
  const picked: string[] = [], view = new MapView(box, () => ({}) as any, { pickRoad: (id: string) => picked.push(id), look() {} } as any), m = view.map as any;
  m.fire('load');
  const at = (x: number, y: number): [number, number] => [x / 100 - 100, 40 - y / 100];
  const top = [at(100, 300), at(250, 150), at(550, 150), at(700, 300)], low = [at(100, 300), at(250, 450), at(550, 450), at(700, 300)];
  const stop = (i: number) => ({ chargeMinutes: 20, pinned: false, charger: { id: i, name: `S${i}`, lon: at(150 + i * 80, 450)[0], lat: at(0, 450)[1] } });
  // Up the first stretch at 5%, flat along the bottom, and down the last at 4%.
  const spread = low.map(([lon, lat], i) => ({ lon, lat, km: i * 40, windFromDeg: 0, elevationM: 0 }));
  const ground = { hasElevation: true, points: Array.from({ length: 121 }, (_, i) => { const a = spread[Math.min(Math.floor(i / 40), 2)], b = spread[Math.min(Math.floor(i / 40), 2) + 1], f = i / 40 - Math.min(Math.floor(i / 40), 2); return { lon: a.lon + (b.lon - a.lon) * f, lat: a.lat + (b.lat - a.lat) * f, km: i, windFromDeg: 0, elevationM: i < 6 ? i * 50 : i < 110 ? 250 : i < 115 ? 250 - (i - 109) * 40 : 10 }; }) };
  const show = (stops: number) => view.show([{ lon: -99, lat: 37, name: 'a' }, { lon: -93, lat: 37, name: 'b' }] as any, { coords: low, route: ground, nearby: [], tolls: [] } as any, { stops: Array.from({ length: stops }, (_, i) => stop(i)) } as any,
    [{ id: '', coords: low, miles: '604 mi', time: '9 h', chosen: true }, { id: 'r1', coords: top, miles: '620 mi', time: '10 h' }]);
  show(6);
  const tags = [...box.querySelectorAll<HTMLElement>('.road-tag')];
  expect(tags.map((t) => [t.tagName, t.className, t.textContent, t.style.visibility])).toEqual([['DIV', 'road-tag chosen', '604 mi9 h', ''], ['BUTTON', 'road-tag', '620 mi10 h', '']]);
  expect(m.sources.others.data.features).toHaveLength(1);
  // Each label is held to a spot on its own road.
  expect(m.project((tags[0] as any).marker.at).y).toBeGreaterThan(300); expect(m.project((tags[1] as any).marker.at).y).toBeLessThan(300);
  tags[1].click();
  expect(picked).toEqual(['r1']);
  expect([box.classList.contains('far'), box.style.getPropertyValue('--stop')]).toEqual([true, '0.00']);
  m.zoom = 9; m.fire('zoom'); m.fire('moveend');
  expect([box.classList.contains('far'), box.style.getPropertyValue('--stop')]).toEqual([false, '1.00']);
  m.zoom = 5; show(2);
  expect(box.classList.contains('far')).toBe(false);
  expect(box.querySelectorAll('.road-tag')).toHaveLength(2);
  // The hills: a stripe over the road, coarser from far away, and a sign beside each hard one.
  const hills = m.sources.hills.data.features.map((f: any) => [f.properties.near, f.properties.slope]);
  expect(hills.filter((h: any) => h[0]).map((h: any) => h[1])).toContain('steep-climb'); expect(hills.some((h: any) => !h[0])).toBe(true);
  expect(hills.some((h: any) => h[1] === 'flat')).toBe(false);
  const order = m.layers.map((l: any) => l.id);
  expect(order.indexOf('hills')).toBeGreaterThan(order.indexOf('tolls')); expect(order.indexOf('hills')).toBeLessThan(order.indexOf('hit'));
  expect([...box.querySelectorAll('.grade')].map((g) => g.textContent)).toEqual(['5%', '4%']);
  view.sketch([{ lat: 38, lon: -99 }, { lat: 38, lon: -93 }]);
  expect(m.sources.hills.data.features).toEqual([]); expect(box.querySelector('.grade')).toBeNull();
  view.clear([]);
  expect(box.querySelectorAll('.road-tag, .sign-pin, .grade')).toHaveLength(0);
});

it('switches to pictures from above and back, and keeps the trip on the map', () => {
  (globalThis as any).matchMedia = () => ({ matches: false, addEventListener() {} });
  const box = document.createElement('div');
  document.body.append(box);
  const asked: (boolean | undefined)[] = [], saved: boolean[] = [];
  const view = new MapView(box, (_, sat) => { asked.push(sat); return {} as any; }, { look() {}, satellite: (on: boolean) => saved.push(on) } as any, [], false), m = view.map as any;
  m.fire('load');
  const road: [number, number][] = [[-99, 37], [-96, 38], [-93, 37]];
  view.show([{ lon: -99, lat: 37, name: 'a' }, { lon: -93, lat: 37, name: 'b' }] as any, { coords: road, route: { hasElevation: false, points: road.map(([lon, lat], i) => ({ lon, lat, km: i * 100, windFromDeg: 0 })) }, nearby: [], tolls: [] } as any, { stops: [] } as any, [], false);
  const [plain, sky] = box.querySelectorAll<HTMLButtonElement>('.sky button'), note = box.querySelector<HTMLElement>('.sky p')!;
  expect([plain.getAttribute('aria-pressed'), sky.getAttribute('aria-pressed')]).toEqual(['true', 'false']);
  const color = () => m.layers.find((l: any) => l.id === 'ribbon-edge').paint['line-color'];
  expect(color()).toBe('#0A3480');
  sky.click(); sky.click();
  expect(m.swaps).toEqual([{ diff: false }]);
  m.fire('style.load');
  expect([asked, saved, sky.getAttribute('aria-pressed'), color()]).toEqual([[false, true], [true], 'true', '#FFFFFF']);
  expect(m.sources.ribbon.data.features).toHaveLength(1);
  // It says so when the pictures don't come, and stops once they do.
  for (let i = 0; i < 3; i++) m.fire('error', { sourceId: 'photo' });
  expect(note.hidden).toBe(false);
  m.fire('data', { sourceId: 'photo', tile: { state: 'loaded' } });
  expect(note.hidden).toBe(true);
  // A road the car can't finish has no plan to draw again, but stays too.
  view.clear([]); view.gap(road, 400);
  plain.click(); m.fire('style.load');
  expect([m.sources.others.data.features.length, m.sources.ribbon.data.features.length, saved]).toEqual([1, 1, [true, false]]);
});

it('has no switch where there are no pictures', () => {
  const box = document.createElement('div');
  new MapView(box, () => ({}) as any, { look() {} } as any);
  expect(box.querySelector('.sky')).toBeNull();
});
