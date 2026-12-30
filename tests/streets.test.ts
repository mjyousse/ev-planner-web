import { describe, expect, it } from 'vitest';
import { StreetNames, digits, fits, houseOn, pieces, readSquare, settle, written, type Street } from '../src/services/streets';

/** Packs a square the way street-names/pack.py does. Every address here is made up. */
function pack(streets: { name: string; town: string; zip: string; runs: [lo: number, hi: number, y1: number, x1: number, y2: number, x2: number][] }[]): ArrayBuffer {
  const t = [...new Set(streets.map((s) => s.town))], z = [...new Set(streets.map((s) => s.zip))], out: number[] = [];
  const num = (v: number) => { while (v > 127) { out.push((v % 128) + 128); v = Math.floor(v / 128); } out.push(v); }, move = (v: number) => num(v < 0 ? -v * 2 - 1 : v * 2);
  for (const s of streets) {
    let house = 0, y = 0, x = 0;
    num(s.runs.length);
    for (const [lo, hi, y1, x1, y2, x2] of s.runs) { num(lo - house); num(hi - lo); move(y1 - y); move(x1 - x); y = y1; x = x1; if (hi > lo) { move(y2 - y); move(x2 - x); y = y2; x = x2; } house = hi; }
  }
  const names = streets.map((s, i) => (i && streets[i - 1].name === s.name ? '' : s.name)).join('\n');
  const words = new TextEncoder().encode(JSON.stringify({ t, z, n: names, a: streets.map((s) => t.indexOf(s.town)), b: streets.map((s) => z.indexOf(s.zip)) }));
  const file = new Uint8Array(4 + words.length + out.length);
  new DataView(file.buffer).setUint32(0, words.length, true); file.set(words, 4); file.set(out, 4 + words.length);
  return file.buffer;
}
const file = pack([
  { name: 'Marlow Street', town: 'Pretend|TX', zip: '78000', runs: [[7701, 7741, 500, 500, 510, 500]] },
  { name: 'Marlow Street', town: 'Elsewhere|TX', zip: '78001', runs: [[100, 100, 900, 900, 900, 900], [205, 215, 905, 900, 905, 905]] },
  { name: 'North Birch Lane', town: 'Pretend|TX', zip: '78000', runs: [[1, 99, 480, 500, 480, 520]] },
  { name: 'Birch Court', town: 'Pretend|TX', zip: '78000', runs: [[1, 99, 520, 500, 520, 520]] },
  { name: 'Quill', town: 'Unincorporated|TX', zip: '', runs: [[10, 20, 505, 505, 505, 510]] },
]);
const list = readSquare(file, 121, -390);
const names = new StreetNames(async (r, c) => (r === 121 && c === -390 ? list : []), () => 'Nearville');
const here = { lat: 30.35, lon: -97.4 };

describe('official street names', () => {
  it('reads a square and places a house along its street', () => {
    expect(list.map((s) => `${s.name}, ${s.city} ${s.state} ${s.zip}`)[1]).toBe('Marlow Street, Elsewhere TX 78001');
    expect(houseOn(list[0], 7721)).toEqual({ lat: expect.closeTo(30.351, 6), lon: expect.closeTo(-97.4, 6) });
    expect(houseOn(list[1], 150)).toBeUndefined();
    expect(houseOn(list[1], 100)).toBeDefined();
  });

  it('finds the address from the start of its street, whatever type is typed', async () => {
    for (const typed of ['marl', 'marlow', 'marlow st', 'marlow street pretend', 'Marlow Street, Pretend, TX 78000']) {
      const [first] = await names.find('7721', typed, [here]);
      expect(first.place, typed).toMatchObject({ name: '7721 Marlow Street', detail: 'Pretend, TX 78000' });
      expect(first.off, typed).toBe(0);
    }
    const [wrong] = await names.find('7721', 'marlow rd', [here]);
    expect(wrong).toMatchObject({ off: 1, place: { name: '7721 Marlow Street' } });
    expect((await names.find('7721', 'marlwo', [here]))[0].place.name).toBe('7721 Marlow Street');
    // The other side of the metro is found too, but not the next one.
    expect((await names.find('7721', 'marl', [{ lat: 30.35, lon: -97.7 }]))[0].place.name).toBe('7721 Marlow Street');
    expect(await names.find('7721', 'marl', [{ lat: 30.35, lon: -98.4 }])).toEqual([]);
    expect(await names.find('9', 'marlow', [here])).toEqual([]);
    expect(await names.find('7721', 'oak', [here])).toEqual([]);
    expect((await names.find('15', 'quill', [here]))[0].place.detail).toBe('Nearville, TX');
  });

  it('still finds a house when part of the list won’t load', async () => {
    const patchy = new StreetNames(async (r, c) => { if (r === 121 && c === -390) return list; throw new Error('503'); });
    expect((await patchy.find('7721', 'marl', [{ lat: 41, lon: -87 }, here]))[0].place.name).toBe('7721 Marlow Street');
  });

  it('puts a wrong street type right', async () => {
    const at = { lat: 30.3505, lon: -97.4001 };
    expect(await names.check({ name: '7713 Marlow Road', detail: 'Pretend, TX 78000', ...at })).toMatchObject({ name: '7713 Marlow Street', detail: 'Pretend, TX 78000' });
    // A number that isn't on record yet still gets the street's real name, and stays where it was.
    expect(await names.check({ name: '7799 Marlow Road', detail: 'Pretend, TX', ...at })).toEqual({ name: '7799 Marlow Street', detail: 'Pretend, TX', ...at });
    expect(await names.check({ name: '7713 Oak Road', detail: 'Pretend, TX', ...at })).toBeUndefined();
    expect(await names.check({ name: '7713 Marlow Road', detail: 'Far away', lat: 35, lon: -90 })).toBeUndefined();
  });

  it('keeps two real streets with the same name apart', async () => {
    const at = { lat: 30.35, lon: -97.4 };
    expect((await names.check({ name: '51 Birch Ct', detail: '', ...at }))?.name).toBe('51 Birch Court');
    expect((await names.check({ name: '51 N Birch Ln', detail: '', ...at }))?.name).toBe('51 North Birch Lane');
    expect((await names.find('51', 'birch', [here])).map((x) => x.place.name)).toEqual(['51 Birch Court', '51 North Birch Lane']);
    expect((await names.find('51', 'birch ct', [here]))[0].place.name).toBe('51 Birch Court');
    // The plain one comes first, a typed direction picks the other, and a wrong one is never a sure match.
    expect((await names.find('51', 'n birch', [here])).map((x) => x.place.name)).toEqual(['51 North Birch Lane']);
    expect((await names.find('51', 's birch ct', [here]))[0].off).toBe(1);
  });

  it('stays in the state of the town that was typed', async () => {
    expect(await names.find('51', 'birch', [{ ...here, state: 'OK' }])).toEqual([]);
    expect((await names.find('51', 'birch', [{ ...here, state: 'TX' }]))[0].place.name).toBe('51 Birch Court');
  });

  it('is unsure of the next town over and of a stray record', async () => {
    const [one] = await names.find('51', 'birch ct', [{ ...here, town: 'Pretend', state: 'TX' }]);
    expect(one).toMatchObject({ off: 0, lone: false });
    expect((await names.find('51', 'birch ct', [{ ...here, town: 'Elsewhere', state: 'TX' }]))[0].off).toBe(1);
    expect(await names.find('51', 'birch rd', [{ ...here, town: 'Elsewhere', state: 'TX' }])).toEqual([]);
    const stray = new StreetNames(async () => [{ name: 'Fern Way', city: 'Pretend', state: 'TX', zip: '78000', runs: new Float64Array([7, 7, 30.35, -97.4, 30.35, -97.4]) }]);
    expect((await stray.find('7', 'fern', [here]))[0].lone).toBe(true);
  });

  it("keeps the type when the record leaves it off", async () => {
    expect((await names.check({ name: '12 Quill Road', detail: '', lat: 30.351, lon: -97.399 }))?.name).toBe('12 Quill Road');
  });

  it('reads names in any form', () => {
    expect(pieces('N Marlow Blvd')).toEqual({ core: 'marlow', type: 'blvd', turn: 'n' });
    expect(pieces('2nd Street NW')).toEqual({ core: '2nd', type: 'st', turn: 'nw' });
    expect(pieces('North Street')).toEqual({ core: 'north', type: 'st', turn: '' });
    expect(pieces('Avenue D')).toEqual({ core: 'avenue d', type: '', turn: '' });
    expect(written('Marlow Rd')).toBe('Marlow Road');
    expect(written('2nd St NW')).toBe('2nd Street NW');
    expect(written('St James Ave')).toBe('St James Avenue');
    expect(written('Mcadams Ln')).toBe('McAdams Lane');
    expect(digits('12-34')).toBe(1234);
    const ninth = { name: '9th Avenue', city: '', state: 'TX', zip: '', runs: new Float64Array() } as Street;
    expect(fits(['9th', 'ave'], ninth)).toBe(0);
    expect(fits(['9th', 'st'], ninth)).toBeUndefined();
    expect(fits(['king'], { name: 'Martin Luther King Jr Boulevard', city: '', state: 'TX', zip: '', runs: new Float64Array() } as Street)).toBe(0.5);
  });

  it('goes by the roads on the map where there is no record', () => {
    const at = { detail: 'Pretend, GA', lat: 33, lon: -84 }, fix = (name: string, ...roads: [string, number][]) => settle({ name, ...at }, roads.map(([n, km]) => ({ name: n, km })))?.name;
    expect(fix('12 Marlow Road', ['Marlow Street', 0.05], ['Birch Lane', 0.01])).toBe('12 Marlow Street');
    // The right one is there, so the closer namesake doesn't count.
    expect(fix('12 Marlow Road', ['Marlow Court', 0.02], ['Marlow Road', 0.4])).toBe('12 Marlow Road');
    // Around the corner isn't close enough to change a name.
    expect(fix('12 Marlow Road', ['Marlow Court', 0.4])).toBe('12 Marlow Road');
    // The map often leaves off a direction, and the other half of the street is another address.
    expect(fix('12 E Marlow Road', ['Marlow Street', 0.05])).toBe('12 E Marlow Street');
    expect(fix('12 Marlow Road NE', ['Marlow Street', 0.05])).toBe('12 Marlow Street NE');
    expect(fix('12 E Marlow Street', ['West Marlow Street', 0.05])).toBe('12 E Marlow Street');
    expect(fix('12 E Marlow Road', ['West Marlow Street', 0.05])).toBe('12 E Marlow Road');
    expect(fix('12 6th Avenue', ['6th Street', 0.05])).toBe('12 6th Avenue');
    expect(fix('12 Marlow Road', ['Marlow', 0.05])).toBe('12 Marlow Road');
    expect(fix('12 Marlow Road', ['Birch Lane', 0.05])).toBeUndefined();
  });

  it('never turns a numbered street into the avenue', async () => {
    const run = (n: number, lat: number) => new Float64Array([n, n, lat, -97.4, lat, -97.4]), s = (name: string, runs: Float64Array) => ({ name, city: 'Pretend', state: 'TX', zip: '78000', runs });
    const names = new StreetNames(async (row, col) => (row === 121 && col === -390 ? [s('29th Avenue', run(51, 30.351)), s('First Avenue', run(51, 30.351)), s('Marlow Street', run(51, 30.351)), s('30th Street', run(9, 30.351))] : []));
    const check = async (name: string) => (await names.check({ name, detail: '', lat: 30.351, lon: -97.4 }))?.name;
    expect(await check('51 29th Street')).toBeUndefined();
    expect(await check('51 First Street')).toBeUndefined();
    expect(await check('51 29th Avenue')).toBe('51 29th Avenue');
    // It has the street but not the house, so the avenue with that number still doesn't count.
    expect(await check('51 30th Street')).toBe('51 30th Street');
    expect(await check('51 Marlow Road')).toBe('51 Marlow Street');
  });

  it('says so when part of the record cannot be read', async () => {
    const half = new StreetNames(async (_, col) => { if (col === -390) throw new Error('offline'); return []; });
    await expect(half.check({ name: '12 Marlow Road', detail: '', lat: 30.351, lon: -97.4999 })).rejects.toThrow();
  });

  it('finds the roads around an address in the packed squares', async () => {
    const none = (lat: number, lon: number) => new Float64Array([0, 0, lat, lon, lat, lon]);
    const roads = new StreetNames(async (row, col) => (row === 121 && col === -390 ? [{ name: 'Marlow Street', city: '', state: '', zip: '', runs: none(30.351, -97.4) }] : []));
    expect((await roads.road({ name: '12 Marlow Road', detail: '', lat: 30.3515, lon: -97.4 }))?.name).toBe('12 Marlow Street');
    // A road without house numbers on record never answers for one.
    expect(await roads.find('12', 'marlow', [{ lat: 30.351, lon: -97.4 }])).toEqual([]);
  });
});
