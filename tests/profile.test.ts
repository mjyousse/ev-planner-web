import { describe, expect, it } from 'vitest';
import { scoreKWh } from '../src/engine/efficient';
import type { DrivingRoute } from '../src/engine/geo';
import { profileOf, scaleOf, spotOn, stretch } from '../src/engine/profile';
import { energyModel } from '../src/engine/trip';
import { perKWh, profileHTML, spotText, strip, type ProfileCard } from '../src/ui/profile';
import { options } from './helpers';

const model = energyModel(options());
const road = (km: number, h: (x: number) => number, hasElevation = true): DrivingRoute => ({ points: Array.from({ length: km + 1 }, (_, i) => ({ lat: 30 + i / 111.2, lon: -97, km: i, elevationM: h(i), windFromDeg: 0, speedLimitKmh: 105 })), travelTime: 3600, hasElevation, hasWeather: false, hasSpeedLimits: true });
// Up at 7% for 10 km, flat, then down again.
const pass = road(100, (x) => (x < 20 ? 500 : x < 30 ? 500 + (x - 20) * 70 : x < 60 ? 1200 : x < 70 ? 1200 - (x - 60) * 70 : 500)), plain = road(130, () => 480);

describe('roads from the side', () => {
  it('adds up to the energy that Efficient compares roads by', () => {
    const p = profileOf(pass, model, stretch(130));
    expect(p.use.reduce((a, u) => a + (u.whPerKm * (u.to - u.from)) / 1000, 0)).toBeCloseTo(scoreKWh(model, pass), 6);
    expect(p.use[0].from).toBe(0); expect(p.use.at(-1)!.to).toBeCloseTo(100, 9);
    // Climbing takes far more than flat road, and going down gives some back.
    expect(spotOn(p, 25).whPerKm).toBeGreaterThan(spotOn(p, 45).whPerKm * 2); expect(spotOn(p, 65).whPerKm).toBeLessThan(0);
    expect(spotOn(p, 25).grade).toBeCloseTo(7, 0); expect(spotOn(p, 45).heightM).toBeCloseTo(1200, 0);
  });

  it('draws every road to one scale, and keeps flat country flat', () => {
    const a = profileOf(pass, model, stretch(130)), b = profileOf(plain, model, stretch(130)), s = scaleOf([a, b]);
    expect(s.km).toBe(130); expect(s.low).toBe(480); expect(s.high).toBeCloseTo(1200, 0); expect(s.back).toBeGreaterThan(0);
    const right = (html: string) => Math.max(...[...html.matchAll(/<rect class="\w+" x="([\d.]+)" width="([\d.]+)"/g)].map((m) => +m[1] + +m[2]));
    expect(right(strip(b, s))).toBeGreaterThan(995); expect(right(strip(a, s))).toBeLessThan(775);
    const alone = scaleOf([b]);
    expect(alone.high - alone.low).toBe(250);
    expect(strip(b, alone)).not.toMatch(/NaN|Infinity/); expect(strip(a, s)).toMatch(/class="steep-climb"/);
  });

  it('shows energy without heights when the hills didn’t load', () => {
    const p = profileOf(road(60, () => 0, false), model, 1.5), html = profileHTML([{ act: 'road', i: 0, name: 'I-35', facts: '37 mi', on: true, profile: p, kWh: 15, stops: [30] } as ProfileCard], scaleOf([p]), true);
    expect(html).not.toMatch(/class="ground"|Up<|NaN/); expect(html).toMatch(/class="energy"/); expect(html).toMatch(/left:50%/);
  });

  it('says what a spot is like', () => {
    expect(spotText({ heightM: 2774, grade: 5.1, whPerKm: 327 }, 99.8, true)).toBe('62 mi in, 9,100 ft, 5% up, 1.9 mi/kWh');
    expect(spotText({ heightM: 2774, grade: -4, whPerKm: -80 }, 99.8, true)).toBe('62 mi in, 9,100 ft, 4% down, getting energy back'); expect(perKWh(100, 20, false)).toBe('5.0 km/kWh');
    expect(profileHTML([{ act: 'road', i: 0, name: '<b>x', facts: '', on: true, profile: profileOf(plain, model, 2), kWh: 1, stops: [] }], scaleOf([profileOf(plain, model, 2)]), true)).not.toContain('<b><b>x');
  });
});
