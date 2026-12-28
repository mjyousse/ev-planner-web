import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { expect, it } from 'vitest';
import { liveStyle } from '../src/ui/basemap';

it('makes maps the map library accepts, drawn or from above', () => {
  for (const [dark, sat] of [[false, false], [true, false], [false, true]] as const) expect(validateStyleMin(liveStyle(dark, sat))).toEqual([]);
});

it('puts names and road numbers over the pictures, and nothing that covers them', () => {
  const { layers, sources } = liveStyle(true, true);
  expect(layers.filter((l) => l.type === 'fill')).toEqual([]);
  const ids = layers.map((l) => l.id);
  expect(ids.slice(0, 3)).toEqual(['land', 'photo', 'photo-close']);
  expect(ids).toEqual(expect.arrayContaining(['freeway', 'main', 'road-number', 'street-name', 'city', 'state-line']));
  expect(JSON.stringify(sources)).toContain('U.S. Geological Survey');
  expect(JSON.stringify(sources)).not.toMatch(/key=|token/);
});
