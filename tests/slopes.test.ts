import { describe, expect, it } from 'vitest';
import { type DrivingRoute } from '../src/engine/geo';
import { hillSigns, hillsOf, hillTotals, overviewKm, roadLine, slopePieces, WINDOW_KM } from '../src/engine/slopes';
import { height } from '../src/format';
import { hillText } from '../src/ui/list';
import { placeSigns } from '../src/ui/tags';

/** A straight road north with a point every kilometer. */
const road = (km: number, h: (x: number) => number): DrivingRoute => ({ points: Array.from({ length: km + 1 }, (_, i) => ({ lat: 30 + i / 111.2, lon: -97, km: i, elevationM: h(i), windFromDeg: 0 })), travelTime: km * 40, hasElevation: true, hasWeather: false, hasSpeedLimits: false });

describe('hills along a road', () => {
  it('reads a hill as a climb, then a drop', () => {
    const r = road(40, (x) => (x < 5 ? 100 : x < 15 ? 100 + (x - 5) * 20 : x < 25 ? 300 : x < 30 ? 300 - (x - 25) * 40 : 100)), p = slopePieces(r);
    expect(p.filter((x) => x.slope !== 'drop' || x.to - x.from > 1.5).map((x) => x.slope)).toEqual(['flat', 'climb', 'flat', 'steep-drop', 'flat']);
    expect(p.find((x) => x.slope === 'climb')!.peak).toBeCloseTo(2, 0.9); expect(p.find((x) => x.slope === 'steep-drop')!.peak).toBeCloseTo(-4, 0.9);
    const t = hillTotals(r)!;
    expect(Math.abs(t.up - 200)).toBeLessThan(8); expect(Math.abs(t.down - 200)).toBeLessThan(8);
  });

  it('covers the whole road with no gaps and no slivers', () => {
    const r = road(300, (x) => 200 + 60 * Math.sin(x / 4) + 25 * Math.sin(x / 1.3) + 200 * Math.sin(x / 50));
    for (const d of [WINDOW_KM, overviewKm(300)]) {
      const p = slopePieces(r, d);
      expect(p[0].from).toBe(0); expect(p.at(-1)!.to).toBeCloseTo(300, 6);
      p.forEach((x, i) => { if (i) { expect(x.from).toBeCloseTo(p[i - 1].to, 9); expect(x.slope).not.toBe(p[i - 1].slope); } expect(x.to - x.from).toBeGreaterThanOrEqual(d * 0.59); });
      expect(p.some((x) => x.slope.endsWith('climb')) && p.some((x) => x.slope.endsWith('drop'))).toBe(true);
    }
    expect(slopePieces(r, overviewKm(300)).length).toBeLessThan(slopePieces(r).length);
  });

  it('leaves small bumps and missing heights out', () => {
    const bumps = road(100, (x) => 100 + 3 * Math.sin(x * 2));
    expect(slopePieces(bumps).map((x) => x.slope)).toEqual(['flat']); expect(hillTotals(bumps)).toEqual({ up: 0, down: 0 }); expect(hillText({ up: 0, down: 0 }, true)).toBe('Flat');
    const none = { ...road(50, (x) => x * 30), hasElevation: false };
    expect(slopePieces(none)).toEqual([]); expect(hillTotals(none)).toBeUndefined(); expect(hillsOf(none)).toBeUndefined();
  });

  it('signs the hardest hills, apart, and never a bridge the heights miss', () => {
    const bridge = road(80, (x) => (x === 40 ? -250 : x >= 10 && x <= 14 ? 100 + (x - 10) * 45 : x > 14 ? 280 : 100)), one = hillSigns(slopePieces(bridge), 80);
    expect(one).toHaveLength(1); expect(one[0].peak).toBeGreaterThan(3); expect(one[0].peak).toBeLessThan(5);
    const many = hillSigns(slopePieces(road(200, (x) => 300 + 140 * Math.sin(x / 3))), 200);
    expect(many.length).toBeGreaterThan(0); expect(many.length).toBeLessThanOrEqual(4);
    many.forEach((x, i) => { if (i) expect((x.from + x.to - many[i - 1].from - many[i - 1].to) / 2).toBeGreaterThan(25); });
  });

  it('adds up leg by leg', () => {
    const r = road(120, (x) => 200 + 80 * Math.sin(x / 8)), all = hillTotals(r)!, a = hillTotals(r, 0, 47)!, b = hillTotals(r, 47, 120)!;
    expect(Math.abs(all.up - a.up - b.up)).toBeLessThan(12); expect(Math.abs(all.down - a.down - b.down)).toBeLessThan(12);
  });

  it('follows the bends of the drawn road', () => {
    const coords = Array.from({ length: 4001 }, (_, i): [number, number] => [-97 + 0.004 * Math.sin(i / 60), 30 + (i * 0.01) / 111.2]);
    const points = Array.from({ length: 41 }, (_, i) => ({ lat: coords[i * 100][1], lon: coords[i * 100][0], km: i * 1.02, elevationM: 0, windFromDeg: 0 }));
    const line = roadLine(coords, points), cut = line.cut(5.1, 9.18);
    expect(cut.length).toBeGreaterThan(390);
    // The ends land on the plan's own points, and everything between is on the drawn line.
    expect(cut[0][1]).toBeCloseTo(coords[500][1], 6); expect(cut.at(-1)![1]).toBeCloseTo(coords[900][1], 6);
    expect(cut.slice(1, -1).every((c) => coords.includes(c))).toBe(true);
    expect(line.at(0)).toEqual(coords[0]); expect(line.at(999)).toEqual(coords.at(-1));
  });

  it('says heights the way people do', () => { expect(height(100, true)).toBe('330 ft'); expect(height(655, true)).toBe('2,150 ft'); expect(height(100, false)).toBe('100 m'); expect(hillText({ up: 302, down: 335 }, true)).toBe('Up 990 ft, down 1,100 ft'); });

  it('puts signs beside the road, off the stops', () => {
    const view = { x: 0, y: 0, w: 400, h: 400 }, line: [number, number][] = [[200, 0], [200, 400]], stop = { x: 205, y: 180, w: 40, h: 40 };
    const [a, b] = placeSigns([{ at: [200, 200], w: 40, h: 18 }, { at: [200, 204], w: 40, h: 18 }], line, [stop], view);
    expect(a!.x + a!.w).toBeLessThan(200); expect(b === undefined || b.y + b.h <= a!.y || b.y >= a!.y + a!.h).toBe(true);
    expect(placeSigns([{ at: [900, 200], w: 40, h: 18 }], line, [], view)).toEqual([undefined]);
  });
});
