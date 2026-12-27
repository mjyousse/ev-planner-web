import { slowerNote, snapSpeed } from '../src/engine/speed';
import { describe, expect, it } from 'vitest';
import { RouteLocator, routeFromCoordinates } from '../src/engine/geo';
import { plan, UnreachableError } from '../src/engine/planner';
import { comparePrice, feedPrice, feedStationId, priceAt, teslaSiteOpen, type FeedStation } from '../src/engine/pricing';
import { buildStations, carCanUse, chargerChain, energyModel, hopKey, paysTeslaRate, planCautions, planTrip, soundsLikeDealer } from '../src/engine/trip';
import { BUILT_INS, EV9_GTLINE, siteKW } from '../src/engine/vehicles';
import { charger, options, station, straightRoute } from './helpers';

const go = (km: number, list: ReturnType<typeof station>[], o = {}, extra = {}) => planTrip({ route: straightRoute(km), waypoints: [], pinned: [], avoided: [], options: options(o), ...extra }, list);

describe('stations', () => {
  it('keeps the id the phone apps give a station without an NREL number', () => {
    expect(feedStationId({ nrel_id: 12 })).toBe(12);
    expect(feedStationId({ nrel_id: null, station_ref: 'abc' })).toBe(-(96354 & 0x3fffffff) - 1);
  });
  it('knows which Tesla sites take other cars, whatever the membership', () => {
    const s = (kw: number, open: boolean | null) => teslaSiteOpen({ network: 'Tesla', openToOthers: open, kw, kwIsGuess: false }, false);
    expect([s(150, null), s(250, null), s(250, false), s(150, true)]).toEqual(['no', 'unconfirmed', 'no', 'yes']);
    expect(teslaSiteOpen({ network: 'Tesla', openToOthers: false, kw: 150, kwIsGuess: false }, true)).toBe('yes');
  });
  // Records as the feed had them on Dec 27, 2026, checked against Tesla's own site pages by hand.
  const tesla = (nrel_id: number, o: Partial<FeedStation>): FeedStation => ({ nrel_id, network: 'Tesla', name: `Site ${nrel_id}`, lat: 30 + nrel_id / 1e6, lon: -97, dc_ports: 12, connectors: ['NACS'], max_kw: 250, open_to_non_tesla: null, price_source: 'dcfctracker', ...o });
  const roundRock = tesla(200615, { price_per_kwh: 0.41, price_note: 'Source: Tesla · Member · Dec 26, 2026 Non-member (public) rate. Tesla rate' });
  const dothan = tesla(237669, { price_per_kwh: 0.62, member_price: 0.39, hours: '24 hours daily. NACS partner enabled.' });
  const ev9 = BUILT_INS.find((v) => v.id.startsWith('kia-ev9'))!, modelY = BUILT_INS.find((v) => v.id.startsWith('tesla-modely'))!;
  it('reads from Tesla’s two prices who may charge, before the older listing', () => {
    const open = (o: Partial<FeedStation>) => buildStations([tesla(1, o)], false)[0].openToOthers;
    expect([buildStations([roundRock], false)[0].openToOthers, buildStations([dothan], false)[0].openToOthers]).toEqual([false, true]);
    expect(open({ price_per_kwh: 0.6, member_price: 0.4, open_to_non_tesla: false })).toBe(true);
    // Upgraded sites keep an old power in the listing, and still take others.
    expect(open({ price_per_kwh: 0.6, member_price: 0.4, open_to_non_tesla: false, max_kw: 150 })).toBe(true);
    expect(open({ price_per_kwh: 0.6, member_price: 0.4, open_to_non_tesla: false, max_kw: null })).toBeNull();
    expect(open({ price_per_kwh: 0.4, price_note: 'Tesla rate', open_to_non_tesla: true })).toBe(false);
    expect(open({ open_to_non_tesla: false, hours: 'NACS partner enabled.' })).toBe(false);
    expect(open({ price_source: 'none', hours: '24 hours daily. NACS partner enabled.' })).toBe(true);
    expect(open({ connectors: ['NACS', 'CCS'] })).toBe(true);
    expect(open({ price_per_kwh: 0.51 })).toBeNull();
    // Another network's note never counts.
    expect(buildStations([{ ...roundRock, network: 'Tesla Destination' }], false)[0].openToOthers).toBeNull();
  });
  it('leaves Tesla-only sites to Teslas and charges each car its own price', () => {
    for (const [car, member, sites] of [[ev9, false, [0.62]], [ev9, true, [0.39]], [modelY, false, [0.41, 0.39]]] as const) {
      const list = buildStations([roundRock, dothan], paysTeslaRate({ vehicle: car, teslaMember: member }));
      expect(list.filter((x) => carCanUse(x, car)).map((x) => x.price.perKWh)).toEqual(sites);
    }
  });
  it('won’t stop a Kia at a Tesla-only site even when it was picked', () => {
    const only = station(100, { name: 'Round Rock', network: 'Tesla', openToOthers: false, kw: 250 }), other = station(120);
    const go = (vehicle: typeof ev9) => planTrip({ route: straightRoute(450), waypoints: [], pinned: [{ id: only.id }], avoided: [], options: options({ vehicle }) }, [only, other, station(250)]);
    const kia = go(ev9), y = go(modelY);
    expect(kia.missed).toEqual([{ id: only.id, name: 'Round Rock', teslaOnly: true }]);
    expect(kia.nearby.some((c) => c.id === only.id)).toBe(false);
    expect(y.missed).toEqual([]);
    expect(y.fastest.stops.some((c) => c.charger.id === only.id)).toBe(true);
  });
  it('does not call a site priced by the minute free', () => {
    const p = feedPrice({ nrel_id: 1, per_minute: 0.4, price_source: 'dcfctracker' }, 'ChargePoint')!;
    expect(comparePrice({ price: p, kw: 120 })).toBeCloseTo(0.2);
  });
  it('uses the price for the hour, also across midnight', () => {
    const p = { perKWh: 0.6, source: 'feed' as const, timeOfDay: [{ start: '22:00', end: '06:00', price_per_kwh: 0.3 }] };
    expect([priceAt(p, 23 * 60).perKWh, priceAt(p, 60).perKWh, priceAt(p, 720).perKWh]).toEqual([0.3, 0.3, 0.6]);
  });
  it('holds 800 V cars back at 250 kW Tesla sites but not at the 500 kW ones', () => {
    expect([siteKW(EV9_GTLINE, { kw: 250, network: 'Tesla' }), siteKW(EV9_GTLINE, { kw: 500, network: 'Tesla' }), siteKW(EV9_GTLINE, { kw: 350, network: 'EVgo' })]).toEqual([125, 500, 350]);
  });
  it('spots a dealer the feed missed, and not a shop with a similar name', () => {
    expect(soundsLikeDealer('Hamilton Ford', 'Ford Charge', 4)).toBe(true);
    expect(soundsLikeDealer('Walmart 1065', 'Electrify America', 4)).toBe(false);
    expect(soundsLikeDealer('Ford City Mall', 'EVgo', 4)).toBe(false);
    expect(buildStations([{ nrel_id: 5, lat: 30, lon: -97, name: 'X', facility_type: 'CAR_DEALER' }], false)[0].dealer).toBe(true);
  });
});

describe('a way through chargers', () => {
  const from = { lat: 30, lon: -97 }, to = { lat: 32.9, lon: -97 };
  const near = station(160, { lon: -97 }), side = station(160, { lon: -96.2 });
  it('goes the straightest way first', () => { expect(chargerChain(from, to, [near, side], options())).toEqual([near]); });
  it('turns to another charger once the real road to the first turns out too long', () => {
    expect(chargerChain(from, to, [near, side], options(), [], { [hopKey(0, near.id)]: 700 })).toEqual([side]);
  });
  it('finds nothing when every hop is too long', () => {
    expect(chargerChain(from, to, [near, side], options(), [], { [hopKey(0, near.id)]: 700, [hopKey(0, side.id)]: 700 })).toBeUndefined();
  });
});

describe('planning', () => {
  it('needs no stop on a short trip', () => { expect(go(150, []).fastest.stops).toHaveLength(0); });

  it('keeps every limit and adds up', () => {
    const list = [80, 160, 240, 320, 400, 480, 560, 640].map((k) => station(k));
    const { fastest: p } = go(700, list);
    expect(p.stops.length).toBeGreaterThan(1);
    for (const s of p.stops) { expect(s.arriveSoC).toBeGreaterThanOrEqual(10 - 1e-6); expect(s.departSoC).toBeLessThanOrEqual(90); }
    expect(p.arrivalSoC).toBeGreaterThanOrEqual(15 - 1e-6);
    expect(p.totalMinutes).toBeCloseTo(p.driveMinutes + p.chargeMinutes + p.overheadMinutes, 6);
    expect(p.soc[0]).toEqual([0, 90]);
  });

  it('says how far the car gets when chargers run out', () => {
    try { go(900, [station(100)]); expect.unreachable(); } catch (e) { expect(e).toBeInstanceOf(UnreachableError); expect((e as UnreachableError).maxReachKm).toBeGreaterThan(99); }
  });

  it('stops where the driver said, leaves with what they said, and keeps away from skipped ones', () => {
    const list = [150, 200, 250, 300, 350].map((k) => station(k));
    const first = go(500, list).fastest.stops[0].charger.id;
    const other = list.find((s) => s.id !== first)!;
    const p = go(500, list, {}, { pinned: [{ id: other.id, departSoC: 72 }], avoided: [first] }).fastest;
    const stop = p.stops.find((s) => s.charger.id === other.id)!;
    expect(stop.pinned).toBe(true);
    expect(stop.departSoC).toBeCloseTo(72);
    expect(p.stops.some((s) => s.charger.id === first)).toBe(false);
  });

  it('charges at the hotel and carries on from there', () => {
    const p = planTrip({ route: straightRoute(500), waypoints: [{ km: 250, dwellMinutes: 600, chargeTo: 90 }], pinned: [], avoided: [], options: options() }, []).fastest;
    expect(p.stops).toHaveLength(0);
    expect(p.waypointMinutes).toBe(600);
    expect(p.arrivalSoC).toBeGreaterThan(15);
  });

  it('finds the chargers again on the way back', () => {
    const there = Array.from({ length: 361 }, (_, i) => ({ lat: 30 + i / 111.19, lon: -97 }));
    const r = routeFromCoordinates([...there, ...there.slice(0, -1).reverse()], 24000, 1);
    const route = { ...r, points: r.points.map((p) => ({ ...p, speedLimitKmh: 110 })) };
    const s = station(200);
    expect(new RouteLocator(route.points, 5).passes(s.lat, s.lon).map((x) => Math.round(x.routeKm / 10) * 10)).toEqual([200, 520]);
    const p = planTrip({ route, waypoints: [], pinned: [], avoided: [], options: options() }, [s]).fastest;
    expect(p.stops.map((x) => x.charger.id)).toEqual([s.id, s.id]);
  });

  it('skips a service plaza on the other side of the road', () => {
    const [north, south] = [station(200, { name: 'Milford, CT - Northbound - Tesla Supercharger' }), station(200, { name: 'Milford, CT - Southbound - Tesla Supercharger', price: { perKWh: 0.1, source: 'feed' } })];
    expect(go(420, [north, south]).fastest.stops.map((x) => x.charger.id)).toEqual([north.id]);
  });

  it('goes for the cheap one only when it pays after the extra miles', () => {
    const near = station(200, { price: { perKWh: 0.6, source: 'feed' } });
    const cheap = station(205, { price: { perKWh: 0.2, source: 'feed' } });
    const r = go(420, [near, cheap]);
    expect((r.cheapest ?? r.fastest).stops[0].charger.id).toBe(cheap.id);
    const far = { ...station(200, { price: { perKWh: 0.58, source: 'feed' } }), lon: -96.86 };
    expect((go(420, [near, far]).cheapest ?? go(420, [near, far]).fastest).stops[0].charger.id).toBe(near.id);
  });

  it('fills up past the usual limit before it relies on a dealer', () => {
    const big = station(60), dealer = station(180, { dealer: true, kw: 50, stalls: 1 });
    const { fastest: p } = go(370, [big, dealer], { startSoC: 60 });
    expect(p.stops.map((s) => s.charger.id)).toEqual([big.id]);
    expect(p.stops[0].departSoC).toBeGreaterThan(90);
    expect(planCautions(p, options()).map((c) => c.kind)).toContain('full');
  });

  it('works when the last bit needs less than a normal charge', () => {
    const p = plan({ route: straightRoute(300), chargers: [charger(150)], model: energyModel(options()), startSoC: 90, targetArrivalSoC: 22, minChargerArrivalSoC: 10 });
    expect(p.arrivalSoC).toBeGreaterThanOrEqual(22 - 1e-6);
  });

  it('stops only at chargers as fast as asked, and never counts a guess as fast', () => {
    const slow = station(195, { kw: 150, price: { perKWh: 0.1, source: 'feed' } }), guess = station(200, { kw: 350, kwIsGuess: true, price: { perKWh: 0.1, source: 'feed' } }), fast = station(205, { kw: 350 });
    const r = go(420, [slow, guess, fast], { minKW: 250 });
    expect(r.usedKW).toBeUndefined();
    for (const p of [r.fastest, r.cheapest ?? r.fastest]) expect(p.stops.map((x) => x.charger.id)).toEqual([fast.id]);
    expect(go(420, [slow, guess, fast]).usedKW).toBeUndefined();
  });

  it('settles for the closest speed that works, and keeps the other limits', () => {
    const list = [station(200, { kw: 62 }), station(200, { kw: 150 }), station(200, { kw: 180, network: 'EVgo' }), station(60, { kw: 350 })];
    const r = go(420, list, { minKW: 350, networks: ['Electrify America'] });
    expect(r.usedKW).toBe(150);
    expect(r.fastest.stops.some((x) => x.charger.id === list[1].id)).toBe(true);
    expect(r.fastest.stops.every((x) => x.charger.network === 'Electrify America' && x.charger.kw >= 150)).toBe(true);
    expect(r.cautions.map((c) => c.kind)).not.toContain('filters');
    expect(go(420, [station(200, { kw: 350, kwIsGuess: true })], { minKW: 50 }).usedKW).toBe(0);
    expect(() => go(420, list, { minKW: 350, networks: ['Electrify America'], strict: true })).toThrow();
  });

  it('keeps a charger picked by hand, however slow', () => {
    const mine = station(180, { kw: 62 }), fast = station(205, { kw: 350 });
    const r = planTrip({ route: straightRoute(420), waypoints: [], pinned: [{ id: mine.id }], avoided: [], options: options({ minKW: 250 }) }, [mine, fast]);
    expect(r.usedKW).toBeUndefined();
    expect(r.fastest.stops.map((x) => x.charger.id)).toContain(mine.id);
  });

  it('says what it settled for in words', () => {
    expect(slowerNote(250, 150, false)).toBe('No trip works with only 250 kW chargers. This one uses 150 kW and up.');
    expect(slowerNote(350, 0, false)).toContain('This one uses any speed.');
    expect([0, 24, 60, 200, 300, 350, 500, 'x', undefined].map(snapSpeed)).toEqual([0, 0, 50, 150, 250, 350, 350, 0, 0]);
  });

  it('goes over the price limit before it takes slower chargers, and says when both had to go', () => {
    const fast = station(200, { kw: 350, price: { perKWh: 0.8, source: 'feed' } }), slow = station(205, { kw: 62, price: { perKWh: 0.3, source: 'feed' } });
    const r = go(420, [fast, slow], { minKW: 250, maxPricePerKWh: 0.5 });
    expect([r.fastest.stops[0].charger.id, r.usedKW, r.cautions.map((c) => c.kind)]).toEqual([fast.id, undefined, ['limits']]);
    const both = go(420, [{ ...fast, kw: 62 }], { minKW: 250, maxPricePerKWh: 0.5 });
    expect(both.usedKW).toBe(0);
    expect(both.cautions[0].text).toBe('No trip fits both your price and speed limits, so this one uses neither.');
  });

  it('leaves out a picked charger that can’t be fitted, and says which', () => {
    const far = station(200), good = station(205), lost = { ...station(200), lat: 45 };
    // Leaving the early one with 20% can't reach anything else.
    const early = station(20);
    const r = planTrip({ route: straightRoute(420), waypoints: [], pinned: [{ id: early.id, departSoC: 20 }, { id: good.id }, { id: lost.id }], avoided: [], options: options({ startSoC: 21 }) }, [early, far, good, lost]);
    expect(r.missed.map((x) => x.id).sort()).toEqual([early.id, lost.id].sort());
    expect(r.fastest.stops.map((x) => x.charger.id)).toContain(good.id);
  });
});
