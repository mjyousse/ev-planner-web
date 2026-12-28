import Planner from './compute.worker?worker&inline';
import { liveFeed } from './services/feed';
import { live } from './services/live';
import { start } from './start';
import { liveStyle } from './ui/basemap';

/** The whole live planner in one script, for trying a build out before it goes anywhere. */
(window as any).planner = start({ services: live, feed: liveFeed, mapStyle: liveStyle, satellite: true, shareable: true, makeWorker: () => new Planner() });
