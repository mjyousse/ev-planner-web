import type { StyleSpecification } from 'maplibre-gl';

/** The map's own colors, drawn over OpenFreeMap's free tiles. Quiet on purpose, so the route is the loudest thing on it. */
export interface MapInk { land: string; water: string; park: string; town: string; road: string; major: string; edge: string; border: string; text: string; halo: string }
export const LIGHT: MapInk = { land: '#E8ECF2', water: '#C5DCF0', park: '#D3E4D3', town: '#DDE3EC', road: '#FFFFFF', major: '#CBD4E1', edge: '#B4C0D0', border: '#98A5B8', text: '#28313F', halo: '#F4F6FA' };
export const DARK: MapInk = { land: '#10161F', water: '#12263C', park: '#15251F', town: '#18202B', road: '#283241', major: '#3E4B60', edge: '#0A0E16', border: '#596679', text: '#C3CBD8', halo: '#0A0E16' };

/** Over photos: white lettering with a dark edge, and the big roads only hinted at. */
const PHOTO: MapInk = { land: '#1A222C', water: '', park: '', town: '', road: '#FFFFFF', major: '#FFFFFF', edge: '#0D1420', border: '#FFFFFF', text: '#FFFFFF', halo: 'rgba(10,14,22,.82)' };

const grow = (...stops: [number, number][]) => ['interpolate', ['exponential', 1.4], ['zoom'], ...stops.flat()] as any;
const name = ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']] as any;
const is = (k: string, ...v: string[]) => ['in', ['get', k], ['literal', v]] as any;

export function liveStyle(dark: boolean, satellite = false): StyleSpecification {
  return satellite ? satelliteStyle(dark) : drawnStyle(dark ? DARK : LIGHT);
}

const USGS = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';
const USGS_CLOSE = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPPlus/ImageServer/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=jpgpng&f=image';
const USGS_CREDIT = 'Pictures: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map" target="_blank">U.S. Geological Survey, National Geospatial Program</a>, USDA';
/**
 * Pictures from above with the same names and road numbers on top. The US government's own, public domain and free
 * for any use with no key. They cover the US. The ready-made tiles stop at zoom 16, about 8 feet a dot. Closer than that a
 * slower service draws the full detail over them, and if it fails the softer picture stays.
 */
function satelliteStyle(dark: boolean): StyleSpecification {
  // At night only the pictures are dimmed, not the roads and names on them.
  const dim = { 'raster-brightness-max': dark ? 0.55 : 1 };
  const s = drawnStyle(PHOTO), see: Record<string, number> = { small: 0, 'main-edge': 0, main: 0.35, freeway: 0.5, 'state-line': 0.7, 'country-line': 0.8 };
  const drawn = s.layers.filter((l) => l.type !== 'fill' && l.type !== 'background' && l.id !== 'river' && see[l.id] !== 0)
    .map((l) => (see[l.id] ? { ...l, paint: { ...l.paint, 'line-opacity': /line$/.test(l.id) ? see[l.id] : ['interpolate', ['linear'], ['zoom'], 11, see[l.id], 14, 0] } } : l.id === 'road-number' ? { ...l, paint: { ...l.paint, 'text-halo-color': PHOTO.halo } } : l));
  return {
    ...s,
    sources: { ...s.sources, photo: { type: 'raster', tiles: [USGS], tileSize: 256, maxzoom: 16, attribution: USGS_CREDIT }, 'photo-close': { type: 'raster', tiles: [USGS_CLOSE], tileSize: 512, minzoom: 16, maxzoom: 18, bounds: [-125, 24, -66, 50] } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': PHOTO.land } },
      { id: 'photo', type: 'raster', source: 'photo', paint: { 'raster-fade-duration': 150, ...dim } },
      { id: 'photo-close', type: 'raster', source: 'photo-close', minzoom: 16, paint: { 'raster-fade-duration': 250, ...dim } },
      ...drawn,
    ] as any,
  };
}

function drawnStyle(c: MapInk): StyleSpecification {
  const line = (id: string, filter: any, color: string, width: any, minzoom = 0, extra: any = {}) =>
    ({ id, type: 'line', source: 'map', 'source-layer': 'transportation', filter, minzoom, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width, ...extra } });
  const place = (id: string, filter: any, size: any, minzoom: number, font = 'Noto Sans Regular', extra: any = {}) =>
    ({ id, type: 'symbol', source: 'map', 'source-layer': 'place', filter, minzoom, layout: { 'text-field': name, 'text-font': [font], 'text-size': size, 'text-max-width': 8, ...extra }, paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.5 } });
  return {
    version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { map: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank">© OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright" target="_blank">© OpenStreetMap</a>' } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      { id: 'park', type: 'fill', source: 'map', 'source-layer': 'park', paint: { 'fill-color': c.park, 'fill-opacity': 0.8 } },
      { id: 'wood', type: 'fill', source: 'map', 'source-layer': 'landcover', filter: is('class', 'wood', 'grass'), paint: { 'fill-color': c.park, 'fill-opacity': 0.5 } },
      { id: 'town', type: 'fill', source: 'map', 'source-layer': 'landuse', filter: is('class', 'residential', 'commercial', 'industrial', 'retail'), paint: { 'fill-color': c.town, 'fill-opacity': 0.8 } },
      { id: 'water', type: 'fill', source: 'map', 'source-layer': 'water', paint: { 'fill-color': c.water } },
      { id: 'river', type: 'line', source: 'map', 'source-layer': 'waterway', minzoom: 7, paint: { 'line-color': c.water, 'line-width': grow([7, 0.6], [14, 3]) } },
      line('small', is('class', 'minor', 'service', 'tertiary', 'secondary'), c.road, grow([9, 0.5], [13, 2.5], [18, 14]), 9),
      line('main-edge', is('class', 'primary', 'trunk', 'motorway'), c.edge, grow([5, 1.2], [9, 3], [13, 7], [18, 26]), 5),
      line('main', is('class', 'primary', 'trunk'), c.road, grow([5, 0.6], [9, 1.8], [13, 5], [18, 22]), 5),
      line('freeway', is('class', 'motorway'), c.major, grow([4, 0.8], [9, 2.4], [13, 6], [18, 24]), 4),
      { id: 'state-line', type: 'line', source: 'map', 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': c.border, 'line-width': grow([3, 0.6], [9, 1.6]), 'line-dasharray': [3, 2] } },
      { id: 'country-line', type: 'line', source: 'map', 'source-layer': 'boundary', filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': c.border, 'line-width': grow([3, 1.2], [9, 2.6]) } },
      { id: 'road-number', type: 'symbol', source: 'map', 'source-layer': 'transportation_name', minzoom: 6.5, filter: ['all', ['has', 'ref'], ['<=', ['get', 'ref_length'], 6], is('class', 'motorway', 'trunk', 'primary')],
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 380, 'text-field': ['get', 'ref'], 'text-font': ['Noto Sans Bold'], 'text-size': 10.5, 'text-rotation-alignment': 'viewport' }, paint: { 'text-color': c.text, 'text-halo-color': c.road, 'text-halo-width': 2.5 } },
      { id: 'street-name', type: 'symbol', source: 'map', 'source-layer': 'transportation_name', minzoom: 13, filter: is('class', 'minor', 'tertiary', 'secondary', 'primary'),
        layout: { 'symbol-placement': 'line', 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': 11.5 }, paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.5 } },
      place('village', is('class', 'village', 'suburb'), 11.5, 10.5),
      place('small-town', is('class', 'town'), grow([7, 11], [12, 15]), 7.5),
      place('state', is('class', 'state'), grow([3, 10], [7, 15]), 3.5, 'Noto Sans Italic', { 'text-letter-spacing': 0.12 }),
      place('city', is('class', 'city'), grow([4, 12], [10, 20]), 3.5, 'Noto Sans Bold', { 'symbol-sort-key': ['get', 'rank'] }),
    ] as any,
  };
}

/** Land, lakes and highways from the preview's own files. It has no lettering, so city names are drawn by the page. */
export function offlineStyle(dark: boolean, land: { states: number[][][][]; lakes: number[][][][] }, roads: GeoJSON.FeatureCollection): StyleSpecification {
  const c = dark ? DARK : LIGHT;
  const poly = (list: number[][][][]): any => ({ type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: list } } });
  return {
    version: 8, sources: { states: poly(land.states), lakes: poly(land.lakes), roads: { type: 'geojson', data: roads, attribution: 'Natural Earth' } },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': c.water } },
      { id: 'land', type: 'fill', source: 'states', paint: { 'fill-color': c.land } },
      { id: 'lakes', type: 'fill', source: 'lakes', paint: { 'fill-color': c.water } },
      { id: 'main', type: 'line', source: 'roads', filter: ['<', ['get', 'k'], 110], minzoom: 5.5, paint: { 'line-color': c.road, 'line-width': grow([5, 0.5], [9, 2]) } },
      { id: 'freeway-edge', type: 'line', source: 'roads', filter: ['>=', ['get', 'k'], 110], paint: { 'line-color': c.edge, 'line-width': grow([4, 1.4], [9, 4.5]) } },
      { id: 'freeway', type: 'line', source: 'roads', filter: ['>=', ['get', 'k'], 110], paint: { 'line-color': c.major, 'line-width': grow([4, 0.8], [9, 3]) } },
      { id: 'state-line', type: 'line', source: 'states', paint: { 'line-color': c.border, 'line-width': 0.9, 'line-dasharray': [3, 2] } },
    ] as any,
  };
}
