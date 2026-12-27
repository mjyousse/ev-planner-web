import qrcode from 'qrcode-generator';
import { KNOWN_NETWORKS } from '../engine/trip';
import { PLUGS, type Plug } from '../engine/plugs';
import { rateText, type Charger } from '../engine/pricing';
import { fastEnough, powerText, speedName, SPEEDS, speedText } from '../engine/speed';
import { EnergyModel } from '../engine/energy';
import { carById, findCars, listed, nextStep, type Car } from '../engine/cars';
import { capacityText, isTeslaCar, type VehicleProfile } from '../engine/vehicles';
import { distance, esc } from '../format';
import { appleLink, googleLinks, type NavStop } from '../links';
import { MODES, type Mode, type Settings } from '../store';
import { icon } from './look';

/** Opens a dialog, closes on Escape, its X, or a click outside, and hands back when it's gone. */
export function open(title: string, html: string, cls = ''): { box: HTMLDialogElement; closed: Promise<void> } {
  const box = document.createElement('dialog');
  box.className = `sheet ${cls}`;
  box.setAttribute('aria-label', title);
  box.innerHTML = `<header><h2>${esc(title)}</h2><button type="button" class="ghost" data-close aria-label="Close">${icon('x')}</button></header><div class="inner">${html}</div>`;
  document.body.append(box);
  const closed = new Promise<void>((ok) => box.addEventListener('close', () => { box.remove(); ok(); }));
  box.addEventListener('click', (e) => { if (e.target === box || (e.target as HTMLElement).closest('[data-close]')) box.close(); });
  box.showModal();
  return { box, closed };
}

/** What the car uses on a flat road at 70 mph in mild weather, the way the planner counts it. */
const check = (name: string, on: boolean, title: string, sub = '') => `<label class="check"><input type="checkbox" name="${name}"${on ? ' checked' : ''}><span>${title}${sub ? `<small>${sub}</small>` : ''}</span></label>`;
const range = (name: string, v: number, min: number, max: number, step: number, title: string, unit: string, sub = '') =>
  `<label class="range"><span>${title}<output data-for="${name}">${unit.replace('#', String(v))}</output></span><input type="range" name="${name}" min="${min}" max="${max}" step="${step}" value="${v}" data-unit="${esc(unit)}">${sub ? `<small>${sub}</small>` : ''}</label>`;

export const MODE_NAME: Record<Mode, string> = { cheapest: 'Cheapest', fastest: 'Fastest', efficient: 'Efficient' };

/** Every setting on one page. Hands back the new settings when closed, or undefined when nothing changed. */
export async function editSettings(s: Settings): Promise<Settings | undefined> {
  const v = carById(s.vehicleId)!, p = s.port[v.id] ?? { port: v.port, adapters: v.adapters };
  const own: Record<string, number> = { ...s.own }, byEpa: Record<string, boolean> = { ...s.byEpa };
  const { box, closed } = open('Car and trip options', `<form>
    <fieldset><legend>Your car</legend>
      <input type="hidden" name="vehicleId" value="${esc(v.id)}">
      <div class="mycar"><div><b data-name></b><small data-trim></small></div><button type="button" class="button" data-change aria-expanded="false">Change car</button></div>
      <div class="picker" data-picker hidden>
        <div class="search"><input type="search" placeholder="Search, like 2024 model y awd" aria-label="Search for a car" autocomplete="off"></div>
        <div data-crumbs class="crumbs"></div><div data-choices></div></div>
      <p class="hint plain" data-car></p>
      <div class="use"><span id="use-label">Plan with</span><div class="seg small" role="group" aria-labelledby="use-label"><button type="button" data-use="epa">EPA figure</button><button type="button" data-use="own">My own number</button></div></div>
      <label class="line" data-ownline><span>What your car gets<small>${s.miles ? 'Miles per kWh' : 'kWh per 100 km'}, from a highway trip in mild weather</small></span><input name="own" type="number" inputmode="decimal" step="any" min="0"></label>
      <p class="hint plain" data-own role="status"></p>
      <label class="line">Charge port<select name="port">${PLUGS.map((x) => `<option value="${x}"${x === p.port ? ' selected' : ''}>${x === 'CCS1' ? 'CCS' : x}</option>`).join('')}</select></label>
      <div class="checks" data-adapters></div>
      ${range('usePct', s.usePct, 70, 150, 5, 'Energy use', '#%', 'Leave it at 100%, and raise it for a roof box, a trailer or a lead foot.')}</fieldset>
    <fieldset><legend>Driving</legend>
      <label class="line">Start each trip with<select name="startWith">${MODES.map((m) => `<option value="${m}"${m === s.startWith ? ' selected' : ''}>${MODE_NAME[m]}</option>`).join('')}</select></label>
      ${range('speedPct', s.speedPct, 80, 120, 5, 'Speed', '#% of the limit')}
      ${range('maxMph', s.maxMph, 55, 90, 5, 'Never faster than', '# mph')}
      ${check('weather', s.weather, 'Use the forecast', 'Wind, cold and heat for the hour you pass each place')}</fieldset>
    <fieldset><legend>Charging</legend>
      ${range('minSoC', s.minSoC, 0, 40, 5, 'Get to chargers with at least', '#%')}
      ${range('maxSoC', s.maxSoC, 60, 100, 5, 'Charge up to', '#%', 'It goes past this only when the next charger is too far.')}
      ${range('stopsBias', Math.round(s.stopsBias * 100), 0, 100, 25, 'Fewer long stops, or more short ones', '#% short')}
      ${range('cheapestMaxExtra', s.cheapestMaxExtra, 0, 240, 15, 'Extra time you’d give to save money', '# min', '0 means any amount. The Cheapest plan stays inside this.')}
      ${check('preferBigger', s.preferBigger, 'Prefer sites with four stalls or more', 'Fewer waits, and one broken stall doesn’t strand you')}
      ${check('skipDealers', s.skipDealers, 'Skip car dealers', 'They often close at night or turn visitors away')}
      <div data-member>${check('teslaMember', s.teslaMember, 'I pay for Tesla’s charging membership')}</div>
      ${check('tollTag', s.tollTag, 'I have a toll tag', 'Like E-ZPass, TxTag or SunPass. Tolls billed by mail cost more')}</fieldset>
    <fieldset><legend>Which chargers</legend>
      <div class="chips">${KNOWN_NETWORKS.map((n) => `<label><input type="checkbox" name="net" value="${esc(n)}"${s.networks.includes(n) ? ' checked' : ''}><span>${esc(n)}</span></label>`).join('')}</div>
      <p class="hint plain">With none picked, it uses them all.</p>
      ${range('maxPrice', Math.round(s.maxPrice * 100), 0, 100, 5, 'Most you’d pay', '# cents/kWh', '0 means any price.')}
      <p class="hint plain">Charger speed is on the trip itself, next to Avoid.</p></fieldset>
    <fieldset><legend>Show</legend>${check('km', !s.miles, 'Kilometers and Celsius')}</fieldset>
    <button type="button" class="main" data-close>Done</button></form>`, 'options');
  const form = box.querySelector('form')!;
  const $ = <T extends HTMLElement>(q: string) => box.querySelector<T>(q)!;
  const car = () => carById((form.elements.namedItem('vehicleId') as HTMLInputElement).value)!;
  const get = (n: string) => form.elements.namedItem(n) as HTMLInputElement;
  const adapters = (have: Plug[]) => {
    const port = get('port').value;
    box.querySelector('[data-adapters]')!.innerHTML = PLUGS.filter((x) => x !== port && x !== 'CHAdeMO').map((x) => check(`ad-${x}`, have.includes(x), `I carry a ${x === 'CCS1' ? 'CCS' : x} adapter`)).join('');
    box.querySelector<HTMLElement>('[data-member]')!.hidden = isTeslaCar(car());
  };
  // The driver's own figure is typed in the unit their car shows, and kept as Wh per km.
  const typed = (wh: number) => (s.miles ? 1000 / wh / 1.609344 : wh / 10);
  let wantsOwn = false;
  const showOwn = () => {
    const c = car(), wh = own[c.id], l = listed(c.id), say = (x: number) => (s.miles ? `${typed(x).toFixed(1)} mi/kWh` : `${typed(x).toFixed(1)} kWh/100 km`), by = wh ? Math.round((1 - wh / c.referenceWhPerKm) * 100) : 0;
    const figure = `the ${l ? 'EPA ' : 'published '}figure${l ? '' : ' for this car'}`;
    for (const b of box.querySelectorAll<HTMLElement>('[data-use]')) b.setAttribute('aria-pressed', String((b.dataset.use === 'own') === wantsOwn));
    $('[data-use=epa]').textContent = l ? 'EPA figure' : 'Published figure';
    $('[data-ownline]').hidden = !wantsOwn;
    get('own').placeholder = typed(c.referenceWhPerKm).toFixed(1);
    $('[data-own]').textContent = !wantsOwn ? `Plans start from ${figure}, about ${say(c.referenceWhPerKm)} at 62 mph, then add speed, hills and weather.`
      : wh ? `Plans start from yours, ${by ? `${Math.abs(by)}% ${by > 0 ? 'better' : 'worse'} than` : 'the same as'} ${figure} of ${say(c.referenceWhPerKm)}, then add speed, hills and weather.`
        : `Until you type one, plans use ${figure}, ${say(c.referenceWhPerKm)}. This page can't read your car, so take it from the trip screen.`;
  };
  const showCar = () => {
    const c = car(), l = listed(c.id);
    $('[data-name]').textContent = c.name; $('[data-trim]').textContent = c.trim;
    const epa = l ? `${l.mpge[0]} MPGe${l.mpge[1] ? `, ${l.mpge[1]} city and ${l.mpge[2]} highway` : ''}. ${l.rangeMi ? `Rated ${s.miles ? `${l.rangeMi} mi` : `${Math.round(l.rangeMi * 1.609344)} km`}. ` : ''}` : 'Pick your exact year and version for its EPA figures. ';
    $('[data-car]').textContent = `${epa}Battery ${capacityText(c)}, up to ${c.maxChargeKW} kW${l ? ', both estimates' : ''}.`;
    get('own').value = own[c.id] ? typed(own[c.id]).toFixed(1) : '';
    wantsOwn = !!own[c.id] && !byEpa[c.id];
    showOwn();
  };
  let path: string[] = [], show = 60;
  const row = (c: Car, full: boolean) => `<li><button type="button" data-id="${esc(c.id)}"${c.id === get('vehicleId').value ? ' aria-current="true"' : ''}><span class="body"><b>${esc(full ? `${c.year} ${c.make} ${c.model}` : c.version || c.model)}</b>${full && c.version ? `<small>${esc(c.version)}</small>` : ''}</span><span class="cost"><b>${c.mpge[0]}<small>MPGe</small></b>${c.rangeMi ? `<small>${s.miles ? `${c.rangeMi} mi` : `${Math.round(c.rangeMi * 1.609344)} km`}</small>` : ''}</span></button></li>`;
  const credit = '<p class="hint plain">EPA ratings, some by way of Natural Resources Canada (Open Government Licence, Canada). Battery and charging figures are estimates.</p>';
  const pick = () => {
    const q = $<HTMLInputElement>('[data-picker] input').value.trim(), at = $('[data-choices]'), crumbs = $('[data-crumbs]');
    if (q) {
      const found = findCars(q);
      crumbs.innerHTML = '';
      at.innerHTML = found.length ? `<ul class="sites cars">${found.slice(0, show).map((c) => row(c, true)).join('')}</ul>${found.length > show ? `<button type="button" class="button" data-more>Show more, ${found.length - show} left</button>` : ''}${credit}` : '<p class="hint plain">No car by that name. Try fewer words, like the model alone.</p>';
      return;
    }
    const n = nextStep(path);
    path = n.path;
    crumbs.innerHTML = path.length ? `<button type="button" class="ghost" data-back="0">All makes</button>${path.map((x, i) => (i < path.length - 1 ? `<button type="button" class="ghost" data-back="${i + 1}">${esc(x)}</button>` : `<b>${esc(x)}</b>`)).join('')}` : '';
    at.innerHTML = n.step === 'version' ? `<ul class="sites cars">${n.cars.map((c) => row(c, false)).join('')}</ul>${credit}` : `<div class="chips pick">${n.choices.map((x) => `<button type="button" data-next="${esc(x)}">${esc(x)}</button>`).join('')}</div>`;
  };
  const openPicker = (on: boolean) => {
    $('[data-picker]').hidden = !on; $('[data-change]').setAttribute('aria-expanded', String(on)); $('[data-change]').textContent = on ? 'Keep this car' : 'Change car';
    if (on) { path = []; show = 60; $<HTMLInputElement>('[data-picker] input').value = ''; pick(); $('[data-picker] input').focus(); }
  };
  $('.use').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-use]');
    if (!b) return;
    wantsOwn = b.dataset.use === 'own';
    if (wantsOwn) delete byEpa[car().id]; else if (own[car().id]) byEpa[car().id] = true;
    showOwn();
    if (wantsOwn) get('own').focus();
  });
  $('.mycar').addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('[data-change]')) openPicker($('[data-picker]').hidden); });
  $('[data-picker]').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.dataset.id) {
      get('vehicleId').value = b.dataset.id;
      const n = s.port[car().id] ?? car(); get('port').value = n.port; adapters(n.adapters); showCar(); openPicker(false); $('[data-change]').focus();
    } else {
      if (b.dataset.next) path = [...path, b.dataset.next]; else if (b.dataset.back) path = path.slice(0, +b.dataset.back); else show += 60;
      pick(); $<HTMLElement>('[data-choices] button')?.focus();
    }
  });
  // Enter in the search box takes the first car instead of closing the page.
  $('[data-picker] input').addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); box.querySelector<HTMLButtonElement>('[data-choices] [data-id]')?.click(); } });
  adapters(p.adapters); showCar();
  form.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.type === 'range') box.querySelector(`[data-for="${t.name}"]`)!.textContent = t.dataset.unit!.replace('#', t.value);
    if (t.closest('[data-picker]')) { show = 60; pick(); }
    if (t.name === 'own') {
      const x = parseFloat(t.value.replace(',', '.')), wh = s.miles ? 1000 / x / 1.609344 : x * 10;
      delete own[car().id];
      if (t.value && !(wh >= 80 && wh <= 700)) { $('[data-own]').textContent = `That doesn't look like ${s.miles ? 'miles per kWh. Most cars get between 2 and 5' : 'kWh per 100 km. Most cars use between 13 and 30'}.`; return; }
      if (t.value) own[car().id] = wh;
      showOwn();
    }
    if (t.name === 'port') adapters([]);
  });
  form.addEventListener('submit', (e) => { e.preventDefault(); box.close(); });
  let next: Settings | undefined;
  box.addEventListener('close', () => {
    const n = (k: string) => +get(k).value, b = (k: string) => get(k).checked;
    const port = get('port').value as Plug, ads = PLUGS.filter((x) => (form.elements.namedItem(`ad-${x}`) as HTMLInputElement | null)?.checked);
    const c = car(), usual = port === c.port && ads.join() === c.adapters.join();
    const ports = { ...s.port };
    if (usual) delete ports[c.id]; else ports[c.id] = { port, adapters: ads };
    next = { ...s, vehicleId: c.id, port: ports, own, byEpa, usePct: n('usePct'), speedPct: n('speedPct'), maxMph: n('maxMph'), weather: b('weather'), minSoC: n('minSoC'), maxSoC: Math.max(n('maxSoC'), n('minSoC') + 20),
      stopsBias: n('stopsBias') / 100, cheapestMaxExtra: n('cheapestMaxExtra'), preferBigger: b('preferBigger'), skipDealers: b('skipDealers'), teslaMember: b('teslaMember'), tollTag: b('tollTag'), startWith: get('startWith').value as Mode,
      networks: [...form.querySelectorAll<HTMLInputElement>('[name=net]:checked')].map((x) => x.value), maxPrice: n('maxPrice') / 100, miles: !b('km') };
  }, { capture: true });
  await closed;
  return next && JSON.stringify(next) !== JSON.stringify(s) ? next : undefined;
}

/** One tap per choice, the same wherever a speed is picked. */
export const speedPicker = (min: number, attr: string) => `<div class="seg speeds" role="group" aria-label="Slowest charger, in kW">${SPEEDS.map((x) => `<button type="button" ${attr} data-kw="${x}" aria-pressed="${x === min}" aria-label="${x ? speedText(x) : 'Any speed'}">${speedName(x)}</button>`).join('')}</div>`;

/** Chargers along the road in the order you pass them, to pick one by speed. */
export async function pickCharger(o: { chargers: Charger[]; minKW: number; miles: boolean; inTrip: Set<number>; chosen: Set<number>; limits: boolean }): Promise<Charger | undefined> {
  const { box, closed } = open('Chargers on the way', '<div data-speeds></div><div class="search"><input type="search" placeholder="Town, network or name" aria-label="Find a charger by town, network or name" autocomplete="off"></div><p class="hint plain" data-count role="status"></p><ul class="sites"></ul><button type="button" class="button" data-more hidden>Show more</button>', 'add');
  const q = <T extends HTMLElement>(s: string) => box.querySelector<T>(s)!;
  // Each site once, where it's closest to the road.
  const once = new Map<number, Charger>();
  for (const c of o.chargers) if (!c.again) once.set(c.id, c);
  const all = [...once.values()].sort((a, b) => a.routeKm - b.routeKm);
  let min = o.minKW, show = 40, out: Charger | undefined;
  const draw = () => {
    const words = q<HTMLInputElement>('input').value.toLowerCase().split(/[\s,]+/).filter(Boolean);
    const named = all.filter((c) => { const t = `${c.name} ${c.network} ${c.city} ${c.state}`.toLowerCase(); return words.every((w) => t.includes(w)); });
    const list = named.filter((c) => fastEnough(c, min)), fastest = Math.max(0, ...named.filter((c) => !c.kwIsGuess).map((c) => c.kw));
    q('[data-speeds]').innerHTML = speedPicker(min, 'data-speed');
    q('[data-count]').textContent = list.length ? `${list.length} ${min ? `at ${speedText(min)}` : 'chargers'}, in the order you pass them.${o.limits ? ' Your network and price limits apply.' : ''}`
      : !named.length ? 'Nothing along this road by that name.' : fastest ? `None along this road at ${speedText(min)}. The fastest here is ${Math.round(fastest)} kW.` : `None along this road at ${speedText(min)}.`;
    q('.sites').innerHTML = list.slice(0, show).map((c) => {
      const off = c.detourKm > 0.8 ? `, ${distance(c.detourKm, o.miles)} off the road` : '', tag = o.chosen.has(c.id) ? 'Your pick' : o.inTrip.has(c.id) ? 'Already a stop in this plan' : '';
      return `<li><button type="button" data-pick="${c.id}"${o.chosen.has(c.id) ? ' disabled' : ''}><span class="kw">${c.kwIsGuess ? '~' : ''}${Math.round(c.kw)}<small>kW</small></span><span class="body"><b>${esc(c.name)}</b><small>${esc([...new Set([c.network, c.city])].filter(Boolean).join(', '))}</small><small>${esc(c.plugs.map((p) => (p === 'CCS1' ? 'CCS' : p)).join(' and ') || 'Plug not listed')}</small><small>${distance(c.routeKm, o.miles)} in${off}</small>${tag ? `<small class="tag">${tag}</small>` : ''}</span><span class="cost"><b>${rateText(c.price)}</b><small>${c.stalls} stall${c.stalls === 1 ? '' : 's'}</small>${o.chosen.has(c.id) ? '' : '<small class="tag">Charge here</small>'}</span></button></li>`;
    }).join('');
    q('[data-more]').hidden = list.length <= show;
  };
  box.addEventListener('input', () => { show = 40; draw(); });
  box.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.dataset.kw) { min = +b.dataset.kw; show = 40; draw(); q(`[data-kw="${min}"]`).focus(); }
    else if (b.dataset.pick) { out = once.get(+b.dataset.pick); box.close(); }
    else if ('more' in b.dataset) { show += 60; draw(); }
  });
  draw();
  await closed;
  return out;
}

/** Local time for a datetime input. */
const local = (ms: number) => { const d = new Date(ms); return new Date(ms - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

export async function pickLeave(at: number | null): Promise<number | null | undefined> {
  const morning = (days: number, h: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d.getTime(); };
  const quick: [string, number][] = ([['Tonight 8 PM', morning(0, 20)], ['Tomorrow 6 AM', morning(1, 6)], ['Tomorrow 9 AM', morning(1, 9)]] as [string, number][]).filter(([, t]) => t > Date.now());
  const { box, closed } = open('When do you leave?', `<div class="acts wide"><button type="button" data-at="0"${at ? '' : ' aria-pressed="true"'}>Now</button>${quick.map(([t, v]) => `<button type="button" data-at="${v}"${at === v ? ' aria-pressed="true"' : ''}>${t}</button>`).join('')}</div>
    <label class="line">Or pick a time<input type="datetime-local" value="${local(at ?? morning(1, 8))}" min="${local(Date.now())}"></label>
    <p class="hint plain">Prices by time of day and the forecast follow this. The forecast reaches 16 days out.</p><button type="button" class="main" data-set>Leave then</button>`);
  let out: number | null | undefined;
  box.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-at],[data-set]');
    if (!b) return;
    if (b.dataset.at != null) out = +b.dataset.at || null;
    else { const t = new Date(box.querySelector('input')!.value).getTime(); if (!Number.isFinite(t)) return; out = t > Date.now() ? t : null; }
    box.close();
  });
  await closed;
  return out;
}

function qr(text: string): string {
  const q = qrcode(0, 'L');
  q.addData(text); q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return `<svg class="qr" viewBox="-3 -3 ${n + 6} ${n + 6}" role="img" aria-label="QR code"><rect x="-3" y="-3" width="${n + 6}" height="${n + 6}" fill="#fff"/><path d="${d}" fill="#0D1420"/></svg>`;
}

/** Ways to get the trip onto a phone. `share` is this page with the trip in it, when the page has an address to share. */
export function sendTrip(stops: NavStop[], avoid: Settings['avoid'], share: string | undefined, own = false) {
  const google = googleLinks(stops, avoid), apple = appleLink(stops, avoid);
  const charges = stops.filter((s) => s.kind === 'charge').length;
  const ways: { id: string; name: string; links: string[]; note: string }[] = [
    { id: 'apple', name: 'Apple Maps', links: [apple], note: 'Needs iOS 18.4 or newer.' },
    { id: 'google', name: 'Google Maps', links: google, note: google.length > 1 ? `Google Maps takes nine stops at a time, so this trip comes in ${google.length} parts. Open the next one when you finish the last.` : '' },
    ...(share ? [{ id: 'share', name: 'This planner', links: [share], note: 'Opens this same trip here. Anyone with the link sees the places in it.' }] : []),
  ];
  const { box } = open('Send to your phone', `<div class="seg" role="group">${ways.map((w, i) => `<button type="button" data-way="${i}">${w.name}</button>`).join('')}</div><div data-way-box></div>`, 'send');
  let way = 0, part = 0;
  const draw = () => {
    const w = ways[way], link = w.links[part];
    box.querySelectorAll('[data-way]').forEach((b, i) => b.setAttribute('aria-pressed', String(i === way)));
    box.querySelector('[data-way-box]')!.innerHTML = `${w.links.length > 1 ? `<div class="seg small">${w.links.map((_, i) => `<button type="button" data-part="${i}" aria-pressed="${i === part}">Part ${i + 1}</button>`).join('')}</div>` : ''}
      ${qr(link)}<p>Point your phone’s camera at the code.${w.id !== 'share' && charges ? ` ${charges === 1 ? 'Your charging stop is' : `All ${charges} charging stops are`} in it.` : ''} ${w.note}${own && w.id !== 'share' ? ' It picks its own road between the stops, so it may not keep to the one you chose here.' : ''}</p>
      <div class="acts wide"><a class="button" href="${esc(link)}" target="_blank" rel="noopener">Open here</a><button type="button" data-copy>Copy link</button></div>`;
  };
  box.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (b?.dataset.way) { way = +b.dataset.way; part = 0; draw(); } else if (b?.dataset.part) { part = +b.dataset.part; draw(); }
    else if (b && 'copy' in b.dataset) { try { await navigator.clipboard.writeText(ways[way].links[part]); b.textContent = 'Copied'; } catch { b.textContent = 'Couldn’t copy'; } }
  });
  draw();
}
