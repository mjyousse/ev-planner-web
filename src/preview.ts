import Planner from './compute.worker?worker&inline';
import { offlineFeed, offlineServices } from './services/offline';
import { start } from './start';
import { offlineStyle } from './ui/basemap';

/** A private preview that needs no network: US highways, city names and a saved charger list ship with it. */
const theme = document.documentElement.dataset.theme;
if (theme) {
  // The viewer can ask for a theme of its own, so the dark rules follow that instead of the computer's setting.
  const real = window.matchMedia.bind(window);
  window.matchMedia = (q) => (/prefers-color-scheme/.test(q) ? Object.assign(new EventTarget(), { matches: theme === 'dark', media: q }) as unknown as MediaQueryList : real(q));
  for (const sheet of document.styleSheets) for (const r of sheet.cssRules) if (r instanceof CSSMediaRule && /prefers-color-scheme/.test(r.conditionText)) r.media.mediaText = theme === 'dark' ? 'all' : 'not all';
  document.documentElement.style.colorScheme = theme;
}
const get = (f: string) => fetch(`data/${f}.json`).then((r) => { if (!r.ok) throw new Error(f); return r.json(); });
const box = document.createElement('p');
box.textContent = 'Loading highways and chargers';
box.style.cssText = 'font:16px system-ui;padding:40px';
document.body.append(box);
Promise.all([get('roads'), get('stations'), get('cities'), get('land'), get('towns')]).then(([roads, stations, cities, land, towns]) => {
  box.remove();
  const services = offlineServices(roads, towns);
  const lines = services.lines();
  start({
    services, feed: offlineFeed(stations.stations ?? stations, stations.generatedAt ?? new Date().toISOString()), mapStyle: (dark) => offlineStyle(dark, land, lines), shareable: false, example: ['Los Angeles', 'Santa Fe'],
    cities: cities.map((c: any) => ({ name: c[0], lat: c[2], lon: c[3], rank: c[5] })),
    preview: 'Private preview. It knows highways and cities, not streets, hills or weather, and its saved charger list is thin in Texas.',
    makeWorker: () => new Planner(),
  });
}).catch(() => { box.textContent = 'The preview’s files didn’t load. Reload the page.'; });
