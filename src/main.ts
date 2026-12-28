import { liveFeed } from './services/feed';
import { live } from './services/live';
import { start } from './start';
import { liveStyle } from './ui/basemap';

start({
  services: live, feed: liveFeed, mapStyle: liveStyle, satellite: true, shareable: true,
  makeWorker: () => new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' }),
});

if ('serviceWorker' in navigator && import.meta.env.PROD) addEventListener('load', () => void navigator.serviceWorker.register('sw.js').catch(() => {}));
