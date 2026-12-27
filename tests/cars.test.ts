import { describe, expect, it } from 'vitest';
import { carById, CARS, findCars, listed, nextStep, profileOf } from '../src/engine/cars';
import { chargeMinutes } from '../src/engine/charge';
import { EnergyModel } from '../src/engine/energy';
import { BUILT_INS, isTeslaCar } from '../src/engine/vehicles';
import { DEFAULTS, decodeTrip, encodeTrip, newTrip, point, vehicleOf } from '../src/store';

const km = 1.609344;

describe('car list', () => {
  it('has every car usable, with its own id', () => {
    expect(CARS.length).toBeGreaterThan(1300);
    expect(new Set(CARS.map((c) => c.id)).size).toBe(CARS.length);
    for (const c of CARS) {
      const v = profileOf(c), mi = 1000 / new EnergyModel(v).whPerKm(70 * km) / km, mins = chargeMinutes(v, 10, 80, 350);
      expect(mi, c.id).toBeGreaterThan(1.2); expect(mi, c.id).toBeLessThan(5);
      expect(mins, c.id).toBeGreaterThan(8); expect(mins, c.id).toBeLessThan(75);
      expect(v.curve[0].soc).toBe(0); expect(v.curve.at(-1)!.soc).toBe(100);
      expect(['NACS', 'CCS1', 'CHAdeMO']).toContain(v.port);
      expect(isTeslaCar(v)).toBe(c.make === 'Tesla');
      expect(c.usableKWh).toBeLessThanOrEqual(c.grossKWh);
    }
  });

  it('starts from the EPA highway figure', () => {
    for (const c of CARS) if (!c.hwyEst && c.src === 'epa') expect(Math.abs(c.refWhKm - (33705 / c.mpge[2]! / km) * 0.85)).toBeLessThan(0.51);
  });

  it('keeps knowing every car people could have saved before', () => {
    for (const b of BUILT_INS) expect(carById(b.id), b.id).toBeDefined();
    expect(listed('kia-ev9-gtline-awd-2026')!.mpge).toEqual([82, 91, 72]);
    expect(listed('kia-ev6-lr-awd')).toBeUndefined();
    expect(vehicleOf({ ...DEFAULTS, vehicleId: 'nothing' }).id).toBe(DEFAULTS.vehicleId);
  });

  it('finds a car by any words in any order', () => {
    const y = findCars('awd model y 2024');
    expect(y.length).toBeGreaterThan(2);
    for (const c of y) { expect(c.model).toBe('Model Y'); expect(c.year).toBe(2024); }
    expect(findCars('ev9')[0]).toMatchObject({ model: 'EV9', year: 2026 });
    expect(findCars('id4')[0].model).toBe('ID.4');
    expect(findCars('MODEL Y').length).toBe(CARS.filter((c) => c.model === 'Model Y').length);
    expect(findCars('  ')).toEqual([]);
    expect(findCars('zzz')).toEqual([]);
  });

  it('walks from make to version, and skips a step with one choice', () => {
    expect(nextStep([])).toMatchObject({ step: 'make' });
    expect(nextStep(['Tesla']).choices).toContain('Model Y');
    const years = nextStep(['Tesla', 'Model Y']);
    expect(years.step).toBe('year'); expect(years.choices[0]).toBe('2027');
    expect(nextStep(['Tesla', 'Model Y', '2026']).cars.map((c) => c.version).sort()).toEqual(['Performance AWD', 'Premium AWD', 'Premium RWD', 'Standard RWD']);
    expect(nextStep(['Jaguar']).path[1]).toBe('I-Pace');
    expect(nextStep(['Mazda']).step).toBe('year');
  });

  it('uses your own figure for that car only', () => {
    const s = { ...DEFAULTS, own: { [DEFAULTS.vehicleId]: 230 } };
    expect(vehicleOf(s).referenceWhPerKm).toBe(230);
    expect(vehicleOf({ ...s, vehicleId: 'tesla-modely-premium-awd-2026' }).referenceWhPerKm).toBe(155);
    expect(vehicleOf(DEFAULTS).referenceWhPerKm).toBe(248);
  });

  it('sends the car in a link, and ignores one it doesn’t know', () => {
    const t = { ...newTrip(), points: [point({ name: 'A', detail: '', lat: 30, lon: -97 }), point({ name: 'B', detail: '', lat: 32, lon: -96 })] };
    const id = 'porsche-macan-gts-electric-2026';
    expect(decodeTrip(encodeTrip(t, { ...DEFAULTS, vehicleId: id }))!.vehicleId).toBe(id);
    expect(decodeTrip(encodeTrip(t, { ...DEFAULTS, vehicleId: 'made-up' }))!.vehicleId).toBeUndefined();
  });
});
