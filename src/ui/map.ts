import maplibregl, { type GeoJSONSource, type LngLatLike, type Map as MLMap, type MapMouseEvent, type MapTouchEvent, type StyleSpecification } from 'maplibre-gl';
import { fastDistanceKm, type LatLon } from '../engine/geo';
import type { TripPlan } from '../engine/planner';
import type { Station } from '../engine/pricing';
import { powerText } from '../engine/speed';
import { comparePrice } from '../engine/pricing';
import type { Road } from '../session';
import type { TripPoint } from '../store';
import { hillsOf, roadLine, type SlopePiece } from '../engine/slopes';
import { HILL, ROUTE } from './look';
import { placeSigns, placeTags, type Box, type Px } from './tags';
import { esc } from '../format';

export interface MapEvents {
  /** The road or a pin is being dragged. `done` is the drop. */
  bend(leg: number, at: LatLon, done: boolean): void;
  movePoint(index: number, at: LatLon, done: boolean): void;
  swapCharger(from: number, to: Station): void;
  openCharger(s: Station): void;
  openStop(id: number): void;
  tapMap(at: LatLon, screen: { x: number; y: number }): void;
  hoverRoad(km: number | undefined): void;
  /** Another road was clicked, by the id it came with. */
  pickRoad(id: string): void;
  /** Switched between the drawn map and pictures from above. */
  satellite?(on: boolean): void;
  /** Somewhere new came into view. Corners of what shows, only when zoomed in enough to care about chargers. */
  look(points: LatLon[]): void;
}

/** A road that isn't chosen, with what its label says. */
export interface OtherRoad { id: string; coords: [number, number][]; miles: string; time: string; chosen?: boolean }

const NONE: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const line = (coordinates: [number, number][], properties: Record<string, unknown> = {}): GeoJSON.Feature => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } });

export class MapView {
  readonly map?: MLMap;
  private pins: maplibregl.Marker[] = [];
  private ghost?: maplibregl.Marker;
  private spot?: maplibregl.Marker;
  private stations: Station[] = [];
  private usable = new Set<number>();
  private road?: Road;
  private ready = false;
  private late: (() => void)[] = [];
  /** True while something on the map is held, so a refresh doesn't rebuild the pin under the finger. */
  holding = false;

  constructor(box: HTMLElement, private style: (dark: boolean, satellite?: boolean) => StyleSpecification, private on: MapEvents, private cities: { name: string; lat: number; lon: number; rank: number }[] = [], /** Pictures from above: shown or not. Left out where there are none. */ private satellite?: boolean) {
    const dark = matchMedia('(prefers-color-scheme: dark)');
    try {
      this.map = new maplibregl.Map({ container: box, style: style(dark.matches, satellite), bounds: [[-124, 25.5], [-67.500, 49]], fitBoundsOptions: { padding: 24 }, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, maxPitch: 0 });
    } catch {
      box.innerHTML = '<p class="nomap">This browser can’t draw the map. Planning and dragging in the list still work.</p>';
      return;
    }
    const m = this.map;
    m.touchZoomRotate.disableRotation();
    m.addControl({ onAdd: () => {
      const d = document.createElement('div');
      d.className = 'maplibregl-ctrl maplibregl-ctrl-group whole';
      d.innerHTML = '<button type="button" aria-label="Show the whole trip" title="Show the whole trip"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg></button>';
      d.onclick = () => { if (this.road) this.fit([this.road.coords, ...(this.last?.[3] ?? []).map((o) => o.coords)].flatMap((c) => c.filter((_, i, a) => i % 40 === 0 || i === a.length - 1))); };
      return d;
    }, onRemove: () => {} }, 'bottom-right');
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    if (satellite !== undefined) this.skySwitch(m, () => redraw());
    const start = () => { if (box.clientWidth < 600) box.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'); this.layers(); this.ready = true; this.late.splice(0).forEach((f) => f()); };
    m.on('load', start);
    // Swapped whole. Changing only what differs never says when it's done, and drops the trip.
    const redraw = () => { this.ready = false; m.setStyle(style(dark.matches, this.satellite), { diff: false }); m.once('style.load', () => { start(); this.dots(); if (this.last) this.show(...this.last); else this.bare?.(); }); };
    dark.addEventListener('change', redraw);
    this.gestures();
    m.on('moveend', () => {
      if (m.getZoom() < 6.5) return;
      const b = m.getBounds(), out: LatLon[] = [];
      for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) out.push({ lat: b.getSouth() + ((b.getNorth() - b.getSouth()) * i) / 4, lon: b.getWest() + ((b.getEast() - b.getWest()) * j) / 4 });
      on.look(out);
    });
    m.on('moveend', () => this.placeLabels());
    // Town names are only on the map once it has settled.
    m.on('idle', () => this.placeGrades());
    m.on('zoom', () => this.sizeStops());
    if (cities.length) { this.nameCities(); m.on('moveend', () => this.nameCities()); }
  }

  /** What's drawn while there is no plan, to draw again after the map itself is swapped. */
  private bare?: () => void;

  private skySwitch(m: MLMap, redraw: () => void) {
    const d = document.createElement('div');
    d.className = 'maplibregl-ctrl maplibregl-ctrl-group sky';
    d.setAttribute('role', 'group'); d.setAttribute('aria-label', 'Map or satellite');
    d.innerHTML = '<button type="button">Map</button><button type="button">Satellite</button><p hidden>The satellite pictures aren’t loading right now.</p>';
    const [plain, sky] = d.querySelectorAll('button'), note = d.querySelector('p')!;
    let failed = 0;
    const paint = () => { plain.setAttribute('aria-pressed', String(!this.satellite)); sky.setAttribute('aria-pressed', String(!!this.satellite)); m.getContainer().classList.toggle('photo', !!this.satellite); note.hidden = !this.satellite || failed < 3; };
    [plain, sky].forEach((b, i) => { b.onclick = () => { if (this.satellite === !!i) return; this.satellite = !!i; failed = 0; paint(); this.on.satellite?.(!!i); redraw(); }; });
    m.on('error', (e: any) => { if (e.sourceId === 'photo' && ++failed === 3) paint(); });
    m.on('data', (e: any) => { if (e.sourceId === 'photo' && e.tile?.state === 'loaded' && failed) { failed = 0; paint(); } });
    paint();
    m.addControl({ onAdd: () => d, onRemove: () => {} }, 'top-right');
  }

  private when(f: () => void) { if (!this.map) return; if (this.ready) f(); else this.late.push(f); }
  private set(id: string, features: GeoJSON.Feature[]) { (this.map!.getSource(id) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features }); }

  private layers() {
    const m = this.map!;
    if (m.getSource('ribbon')) return;
    for (const id of ['others', 'ribbon', 'tolls', 'hills', 'hit', 'rubber', 'chargers']) m.addSource(id, { type: 'geojson', data: NONE });
    const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
    // On photos every road gets a white edge and keeps the light map's colors, day or night. The phone apps do the same.
    const photo = !!this.satellite, dark = photo || matchMedia('(prefers-color-scheme: dark)').matches;
    const w = (add: number) => ['interpolate', ['linear'], ['zoom'], 4, 3.5 + add, 10, 6 + add] as any;
    m.addLayer({ id: 'chargers', type: 'circle', source: 'chargers', minzoom: 5.2, paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 5, ['case', ['get', 'near'], 2.4, 1.3], 10, ['case', ['get', 'near'], 7, 4.5]] as any,
      'circle-color': ['get', 'color'] as any, 'circle-stroke-color': dark && !photo ? '#0A0E16' : '#FFFFFF', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 5, 0.3, 9, 1.4] as any, 'circle-opacity': ['case', ['get', 'near'], 1, 0.55] as any } });
    // The preview's map has no lettering of its own.
    if (m.getStyle().glyphs) m.addLayer({ id: 'charger-kw', type: 'symbol', source: 'chargers', minzoom: 9, layout: { 'text-field': ['get', 'kw'] as any, 'text-font': ['Noto Sans Bold'], 'text-size': 11.5, 'text-anchor': 'top', 'text-offset': [0, 0.7], 'symbol-sort-key': ['case', ['get', 'near'], 0, 1] as any },
      paint: { 'text-color': dark ? '#F1F4F9' : '#0D1420', 'text-halo-color': dark ? '#0A0E16' : '#FFFFFF', 'text-halo-width': 1.6 } });
    if (photo) m.addLayer({ id: 'others-edge', type: 'line', source: 'others', layout: round, paint: { 'line-color': '#FFFFFF', 'line-width': 7, 'line-opacity': 0.9 } });
    m.addLayer({ id: 'others', type: 'line', source: 'others', layout: round, paint: { 'line-color': dark && !photo ? '#7E8CA1' : photo ? '#6B7789' : '#8793A5', 'line-width': 4, 'line-opacity': photo ? 1 : 0.75 } });
    m.addLayer({ id: 'others-hit', type: 'line', source: 'others', layout: round, paint: { 'line-color': '#000', 'line-width': 22, 'line-opacity': 0 } });
    m.addLayer({ id: 'ribbon-edge', type: 'line', source: 'ribbon', layout: round, paint: { 'line-color': photo ? '#FFFFFF' : dark ? '#0A2860' : '#0A3480', 'line-width': w(3.5) } });
    m.addLayer({ id: 'ribbon', type: 'line', source: 'ribbon', layout: round, paint: { 'line-color': dark && !photo ? ROUTE.dark : ROUTE.light, 'line-width': w(0) } });
    m.addLayer({ id: 'tolls', type: 'line', source: 'tolls', layout: round, paint: { 'line-color': dark && !photo ? '#C3A6F5' : '#6A3D9A', 'line-width': w(0) } });
    // Whole-trip hills while the trip is on one screen, close-up ones from zoom 8. The road's own color stays on both sides.
    const hill = HILL[dark && !photo ? 'dark' : 'light'];
    for (const [id, near, range] of [['hills-far', false, { maxzoom: 8 }], ['hills', true, { minzoom: 8 }]] as const) m.addLayer({ id, type: 'line', source: 'hills', ...range, filter: ['==', ['get', 'near'], near], layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': ['match', ['get', 'slope'], ...Object.entries(hill).flat(), 'transparent'] as any, 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 2.1, 10, 3.6] as any } });
    m.addLayer({ id: 'rubber', type: 'line', source: 'rubber', layout: round, paint: { 'line-color': dark ? '#F1F4F9' : '#0D1420', 'line-width': 2.5, 'line-dasharray': [1.5, 2] } });
    m.addLayer({ id: 'hit', type: 'line', source: 'hit', layout: round, paint: { 'line-color': '#000', 'line-width': 26, 'line-opacity': 0 } });
  }

  // Chargers

  setStations(list: Station[], usable: Set<number>) { this.stations = list; this.usable = usable; this.dots(); }
  private near = new Set<number>();
  private dots() {
    this.when(() => this.set('chargers', this.stations.filter((s) => this.usable.has(s.id)).map((s) => {
      const p = comparePrice(s);
      const color = s.price.source === 'estimate' ? '#8793A5' : p < 0.4 ? '#17A35C' : p < 0.55 ? '#C98A12' : '#C0341D';
      return { type: 'Feature', properties: { id: s.id, color, near: this.near.has(s.id), kw: powerText(s) }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } };
    })));
  }

  // The trip

  private last?: [TripPoint[], Road, TripPlan, OtherRoad[], boolean];
  /** `others` are the gray roads. A label for the chosen one comes with them when there's something to compare. */
  show(points: TripPoint[], road: Road, plan: TripPlan, tags: OtherRoad[], hilly = true) {
    const others = tags.filter((o) => !o.chosen);
    this.last = [points, road, plan, tags, hilly];
    this.road = road;
    this.near = new Set(road.nearby.map((c) => c.id));
    this.dots();
    this.when(() => {
      this.set('others', others.map((o) => line(o.coords, { id: o.id })));
      this.set('ribbon', [line(road.coords)]);
      this.set('tolls', (road.tolls ?? []).flatMap((t) => t.pieces.map((p) => line(p))));
      this.set('hit', [line(road.coords)]);
      this.set('rubber', []);
      this.map!.setPaintProperty('ribbon', 'line-opacity', 1);
      this.set('hills', hilly ? this.stripe(road) : []);
    });
    this.grade(hilly ? road : undefined);
    this.sizeStops();
    if (!this.holding) this.place(points, plan);
    this.label(tags);
  }

  private stripes = new WeakMap<Road, GeoJSON.Feature[]>();
  /** Where the road climbs and drops, in pieces that follow its bends. */
  private stripe(road: Road): GeoJSON.Feature[] {
    let out = this.stripes.get(road);
    if (!out) {
      const hills = hillsOf(road.route), at = hills && roadLine(road.coords, road.route.points);
      const pieces = (list: SlopePiece[], near: boolean) => list.filter((p) => p.slope !== 'flat').map((p) => line(at!.cut(p.from, p.to), { slope: p.slope, near }));
      this.stripes.set(road, out = hills ? [...pieces(hills.far, false), ...pieces(hills.near, true)] : []);
    }
    return out;
  }

  private grades: { at: [number, number]; el: HTMLElement; pin: maplibregl.Marker }[] = [];
  /** Small signs at the hardest hills. */
  private grade(road?: Road) {
    this.grades.splice(0).forEach((g) => g.pin.remove());
    const signs = road && hillsOf(road.route)?.signs;
    if (!this.map || !signs?.length) return;
    const on = roadLine(road!.coords, road!.route.points);
    for (const s of signs) {
      const el = document.createElement('div'), at = on.at((s.from + s.to) / 2);
      el.className = `grade ${s.peak > 0 ? 'up' : 'down'}`;
      el.innerHTML = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 1 9.5 9h-9z"/></svg>${Math.round(Math.abs(s.peak))}%`;
      el.setAttribute('aria-label', `${Math.round(Math.abs(s.peak))}% ${s.peak > 0 ? 'climb' : 'drop'}`);
      el.style.visibility = 'hidden';
      this.grades.push({ at, el, pin: new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(at).addTo(this.map) });
    }
    this.placeGrades();
  }
  /** They give way to the stops, the road labels and the names of towns. */
  private placeGrades() {
    const m = this.map;
    if (!m || !this.grades.length || !this.road) return;
    const { box, view } = this.boxes(), z = m.getZoom();
    const taken = [...this.pins.map((p) => p.getElement()), ...this.tags.filter((t) => t.el.style.visibility !== 'hidden').map((t) => t.el), ...m.getContainer().querySelectorAll('.maplibregl-ctrl-group, .city')].map(box);
    const layers = ['city', 'small-town', 'state'].filter((l) => m.getLayer(l));
    if (layers.length && this.ready) for (const f of m.queryRenderedFeatures({ layers })) {
      if (f.geometry.type !== 'Point') continue;
      // The map draws these itself, so their size is worked out from the letters.
      const p = m.project(f.geometry.coordinates as [number, number]), size = Math.min(Math.max(12 + (z - 4) * 1.35, 11), 20), em = String(f.properties.name_en ?? f.properties['name:latin'] ?? f.properties.name ?? '').length * 0.6;
      const w = Math.min(em, 8) * size, h = Math.ceil(em / 8) * size * 1.25;
      taken.push({ x: p.x - w / 2, y: p.y - h / 2, w, h });
    }
    const step = Math.max(1, Math.floor(this.road.coords.length / 1500));
    const road = this.road.coords.filter((_, i, a) => i % step === 0 || i === a.length - 1).map((c): Px => { const p = m.project(c); return [p.x, p.y]; });
    const px = this.grades.map((g): Px => { const p = m.project(g.at); return [p.x, p.y]; });
    placeSigns(this.grades.map((g, i) => ({ at: px[i], w: g.el.offsetWidth, h: g.el.offsetHeight })), road, taken, view).forEach((b, i) => {
      const { el, pin } = this.grades[i];
      el.style.visibility = b ? '' : 'hidden';
      if (b) pin.setOffset([b.x + b.w / 2 - px[i][0], b.y + b.h / 2 - px[i][1]]);
    });
  }

  /** Measures things on the page from the map's own corner. */
  private boxes() {
    const frame = this.map!.getContainer().getBoundingClientRect();
    return { view: { x: 0, y: 0, w: frame.width, h: frame.height }, box: (el: Element): Box => { const r = el.getBoundingClientRect(); return { x: r.left - frame.left, y: r.top - frame.top, w: r.width, h: r.height }; } };
  }

  private tags: { road: OtherRoad; el: HTMLElement; pin: maplibregl.Marker }[] = [];
  /** Miles and time on every road when there's more than one. Clicking takes that road. */
  private label(roads: OtherRoad[]) {
    this.tags.splice(0).forEach((t) => t.pin.remove());
    if (!this.map) return;
    for (const road of roads) {
      const el = document.createElement(road.chosen ? 'div' : 'button');
      el.className = `road-tag${road.chosen ? ' chosen' : ''}`;
      el.innerHTML = `<b>${esc(road.miles)}</b><span>${esc(road.time)}</span>`;
      if (!road.chosen) {
        (el as HTMLButtonElement).type = 'button';
        el.setAttribute('aria-label', `Take this road instead: ${road.miles}, ${road.time}`);
        el.title = 'Take this road instead';
        el.addEventListener('click', (e) => { e.stopPropagation(); this.on.pickRoad(road.id); });
      }
      el.style.visibility = 'hidden';
      this.tags.push({ road, el, pin: new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(road.coords[0]).addTo(this.map) });
    }
    this.placeLabels();
  }
  /** Puts each label beside its road, where the other roads and the stops leave room. Worked out again after every move. */
  private placeLabels() {
    const m = this.map;
    if (!m) return;
    if (!this.tags.length) { this.placeGrades(); return; }
    const { box, view } = this.boxes();
    const stops = [...this.pins.map((p) => p.getElement()), ...m.getContainer().querySelectorAll('.maplibregl-ctrl-group')].map(box);
    const roads = this.tags.map(({ road, el }) => {
      const step = Math.max(1, Math.floor(road.coords.length / 1500));
      return { line: road.coords.filter((_, i, a) => i % step === 0 || i === a.length - 1).map((c): Px => { const p = m.project(c); return [p.x, p.y]; }), w: el.offsetWidth, h: el.offsetHeight };
    });
    placeTags(roads, stops, view).forEach((spot, i) => {
      const { el, pin } = this.tags[i];
      el.style.visibility = spot ? '' : 'hidden';
      if (!spot) return;
      pin.setLngLat(m.unproject(spot.at)).setOffset([spot.box.x + spot.box.w / 2 - spot.at[0], spot.box.y + spot.box.h / 2 - spot.at[1]]);
    });
    this.placeGrades();
  }

  /** Stop numbers are small while a long trip is all on screen, and grow as you zoom in. */
  private sizeStops() {
    const m = this.map;
    if (!m) return;
    const z = Math.min(Math.max((m.getZoom() - 6) / 2.5, 0), 1), many = (this.last?.[2].stops.length ?? 0) > 4;
    const box = m.getContainer();
    box.style.setProperty('--stop', many ? z.toFixed(2) : '1');
    box.classList.toggle('far', many && z < 0.5);
  }

  /** Says something next to the pin or the piece of road being held. */
  tell(text: string) {
    const held = this.map?.getContainer().querySelector<HTMLElement>('.pin.held');
    if (!held) return;
    const el = held.querySelector<HTMLElement>('.say') ?? held.appendChild(Object.assign(document.createElement('span'), { className: 'say' }));
    el.textContent = text;
  }

  clear(points: (TripPoint | null)[]) {
    this.bare = undefined;
    this.label([]); this.grade();
    this.last = undefined; this.road = undefined; this.near = new Set(); this.dots();
    this.when(() => { for (const s of ['others', 'ribbon', 'tolls', 'hills', 'hit', 'rubber']) this.set(s, []); });
    this.place(points.filter((p): p is TripPoint => !!p), undefined, points);
  }

  /** When there is no plan: blue as far as the car gets, then gray. */
  gap(coords: [number, number][], reachKm: number) {
    let km = 0, i = 1;
    for (; i < coords.length && km < reachKm; i++) km += fastDistanceKm(coords[i - 1][1], coords[i - 1][0], coords[i][1], coords[i][0]);
    this.bare = () => { this.set('others', [line(coords)]); this.set('ribbon', i > 2 ? [line(coords.slice(0, i))] : []); };
    this.when(this.bare);
    this.fit(coords);
  }

  /** Straight dashes through the places while their order is being changed. */
  sketch(points: LatLon[]) { this.when(() => { this.set('rubber', points.length > 1 ? [line(points.map((p) => [p.lon, p.lat]))] : []); this.map!.setPaintProperty('ribbon', 'line-opacity', points.length ? 0.35 : 1); if (points.length) this.set('hills', []); }); if (points.length) this.grade(); }

  private place(points: TripPoint[], plan?: TripPlan, all: (TripPoint | null)[] = points) {
    const m = this.map;
    if (!m) return;
    this.pins.splice(0).forEach((p) => p.remove());
    let n = 0;
    all.forEach((p, i) => {
      if (!p) return;
      const kind = i === 0 ? 'start' : i === all.length - 1 ? 'end' : p.via ? 'via' : 'stop';
      const el = document.createElement('button');
      el.className = `pin ${kind}`;
      el.type = 'button';
      el.setAttribute('aria-label', `${p.name}. Drag to move it.`);
      if (kind === 'stop') el.textContent = String.fromCharCode(65 + n++);
      const marker = new maplibregl.Marker({ element: el, draggable: true, anchor: 'center' }).setLngLat([p.lon, p.lat]).addTo(m);
      const at = () => { const l = marker.getLngLat(); return { lat: l.lat, lon: l.lng }; };
      marker.on('dragstart', () => { this.holding = true; el.classList.add('held'); });
      marker.on('drag', () => this.on.movePoint(i, at(), false));
      marker.on('dragend', () => { this.holding = false; el.classList.remove('held'); el.querySelector('.say')?.remove(); this.on.movePoint(i, at(), true); });
      this.pins.push(marker);
    });
    plan?.stops.forEach((s, i) => {
      const el = document.createElement('button');
      el.className = `sign-pin${s.pinned ? ' chosen' : ''}`;
      el.type = 'button';
      el.innerHTML = `<b>${i + 1}</b><span>${Math.round(s.chargeMinutes)} min</span>`;
      el.setAttribute('aria-label', `Charging stop ${i + 1}, ${s.charger.name}. Drag onto another charger to use that one.`);
      const home: LngLatLike = [s.charger.lon, s.charger.lat];
      const marker = new maplibregl.Marker({ element: el, draggable: true, anchor: 'bottom', offset: [0, -7] }).setLngLat(home).addTo(m);
      let target: Station | undefined, moved = false;
      marker.on('dragstart', () => { this.holding = true; moved = true; el.classList.add('held'); });
      marker.on('drag', () => {
        const l = marker.getLngLat();
        target = this.nearestCharger({ lat: l.lat, lon: l.lng }, 46);
        this.point(target && target.id !== s.charger.id ? target : undefined, target ? `${esc(target.name)}` : undefined);
      });
      marker.on('dragend', () => {
        this.holding = false; el.classList.remove('held'); this.point();
        setTimeout(() => { moved = false; }, 50);
        if (target && target.id !== s.charger.id) this.on.swapCharger(s.charger.id, target); else marker.setLngLat(home);
      });
      el.addEventListener('click', (e) => { e.stopPropagation(); if (!moved) this.on.openStop(s.charger.id); });
      this.pins.push(marker);
    });
  }

  nearestCharger(at: LatLon, withinPx: number): Station | undefined {
    const m = this.map!, p = m.project([at.lon, at.lat]);
    let best: Station | undefined, d = withinPx;
    for (const s of this.stations) {
      if (!this.usable.has(s.id) || Math.abs(s.lat - at.lat) > 3) continue;
      const q = m.project([s.lon, s.lat]), x = Math.hypot(q.x - p.x, q.y - p.y);
      if (x < d) { d = x; best = s; }
    }
    return best;
  }

  /** A ring on one spot, with an optional label. Used for the chart's cursor and for the charger under a dragged pin. */
  point(at?: LatLon, label?: string) {
    if (!this.map) return;
    if (!at) { this.spot?.remove(); this.spot = undefined; return; }
    if (!this.spot) { const el = document.createElement('div'); el.className = 'spot'; this.spot = new maplibregl.Marker({ element: el }).setLngLat([at.lon, at.lat]).addTo(this.map); }
    this.spot.setLngLat([at.lon, at.lat]);
    this.spot.getElement().innerHTML = label ? `<span>${label}</span>` : '';
  }

  fit(coords: [number, number][]) {
    if (!this.map || !coords.length) return;
    this.map.resize();
    const b = new maplibregl.LngLatBounds();
    for (const c of coords) b.extend(c);
    const small = this.map.getContainer().clientWidth < 600;
    this.map.fitBounds(b, { padding: small ? 34 : { top: 70, bottom: 50, left: 60, right: 70 }, maxZoom: 12, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 700 });
  }
  flyTo(at: LatLon) { this.map?.easeTo({ center: [at.lon, at.lat], zoom: Math.max(this.map.getZoom(), 10.5), duration: 600 }); }

  private lift(at: LngLatLike) {
    const el = document.createElement('div');
    el.className = 'pin via held';
    this.ghost = new maplibregl.Marker({ element: el }).setLngLat(at).addTo(this.map!);
  }

  private gestures() {
    const m = this.map!;
    const kmAt = (at: LatLon) => {
      const pts = this.road?.route.points ?? [];
      let best = 0, d = Infinity;
      pts.forEach((p, i) => { const x = fastDistanceKm(at.lat, at.lon, p.lat, p.lon); if (x < d) { d = x; best = i; } });
      return pts[best]?.km ?? 0;
    };
    const ll = (e: { lngLat: { lat: number; lng: number } }) => ({ lat: e.lngLat.lat, lon: e.lngLat.lng });

    // Pulling the road: press on the line and drag it to where you want to go through.
    const grab = (e: MapMouseEvent | MapTouchEvent) => {
      if (!this.road || ('points' in e && e.points.length > 1) || ('button' in e.originalEvent && e.originalEvent.button !== 0)) return;
      const km = kmAt(ll(e));
      const leg = Math.max(0, this.road.pointKm.findIndex((x) => x > km) - 1);
      const from = e.point;
      let on = false, armed = true, wait = 0;
      // A finger on the road usually means to move the map, so there the road is only picked up after a short hold.
      if ('touches' in e.originalEvent) {
        armed = false;
        wait = window.setTimeout(() => { armed = true; m.dragPan.disable(); navigator.vibrate?.(12); this.lift(e.lngLat); on = true; this.holding = true; }, 300);
      } else e.preventDefault();
      const move = (x: MapMouseEvent | MapTouchEvent) => {
        if (!on && Math.hypot(x.point.x - from.x, x.point.y - from.y) < 6) return;
        if (!armed) { clearTimeout(wait); stop(); return; }
        if (!on) { on = true; this.holding = true; this.lift(x.lngLat); }
        this.ghost!.setLngLat(x.lngLat);
        this.on.bend(leg, ll(x), false);
      };
      const stop = () => { m.off('mousemove', move); m.off('touchmove', move); m.off('mouseup', up); m.off('touchend', up); m.off('touchcancel', up); };
      const up = () => {
        clearTimeout(wait); stop(); m.dragPan.enable();
        this.holding = false;
        const at = this.ghost?.getLngLat();
        this.ghost?.remove(); this.ghost = undefined;
        if (on && at) { this.justDragged = Date.now(); this.on.bend(leg, { lat: at.lat, lon: at.lng }, true); }
      };
      m.on('mousemove', move); m.on('touchmove', move); m.on('mouseup', up); m.on('touchend', up); m.on('touchcancel', up);
    };
    m.on('mousedown', 'hit', (e) => { if (!this.over(e.point, ['chargers'])) grab(e); });
    m.on('touchstart', 'hit', grab);
    m.on('mousemove', 'hit', (e) => { if (this.holding) return; m.getCanvas().style.cursor = 'grab'; const km = kmAt(ll(e)); this.on.hoverRoad(km); });
    m.on('mouseleave', 'hit', () => { m.getCanvas().style.cursor = ''; this.on.hoverRoad(undefined); });
    m.on('mousemove', 'others-hit', (e) => { if (!this.holding && !m.queryRenderedFeatures(e.point, { layers: ['hit'] }).length) m.getCanvas().style.cursor = 'pointer'; });
    m.on('mouseleave', 'others-hit', () => { m.getCanvas().style.cursor = ''; });
    m.on('mouseenter', 'chargers', () => { m.getCanvas().style.cursor = 'pointer'; });
    m.on('mouseleave', 'chargers', () => { m.getCanvas().style.cursor = ''; });
    m.on('click', (e) => {
      if (Date.now() - this.justDragged < 250) return;
      const id = this.over(e.point, ['chargers'], 6);
      const s = id != null ? this.stations.find((x) => x.id === id) : undefined;
      if (s) { this.on.openCharger(s); return; }
      const other = this.ready && !m.queryRenderedFeatures(e.point, { layers: ['hit'] }).length ? m.queryRenderedFeatures(e.point, { layers: ['others-hit'] })[0]?.properties?.id : undefined;
      if (other) this.on.pickRoad(other); else this.on.tapMap(ll(e), { x: e.point.x, y: e.point.y });
    });
  }
  private justDragged = 0;
  private over(p: { x: number; y: number }, layers: string[], pad = 3): number | undefined {
    const m = this.map!;
    if (!this.ready || !m.getLayer(layers[0])) return undefined;
    return m.queryRenderedFeatures([[p.x - pad, p.y - pad], [p.x + pad, p.y + pad]], { layers })[0]?.properties?.id;
  }

  private names: maplibregl.Marker[] = [];
  private nameCities() {
    const m = this.map!, z = m.getZoom(), b = m.getBounds();
    this.names.splice(0).forEach((n) => n.remove());
    const taken: { x: number; y: number }[] = [];
    for (const c of this.cities) {
      if (taken.length > 45) break;
      if (!b.contains([c.lon, c.lat]) || c.rank > z * 1.5 - 1) continue;
      const p = m.project([c.lon, c.lat]);
      if (taken.some((t) => Math.abs(t.x - p.x) < 86 && Math.abs(t.y - p.y) < 24)) continue;
      taken.push(p);
      const el = document.createElement('div');
      el.className = 'city'; el.textContent = c.name;
      this.names.push(new maplibregl.Marker({ element: el, anchor: 'left', offset: [5, 0] }).setLngLat([c.lon, c.lat]).addTo(m));
    }
  }
}
