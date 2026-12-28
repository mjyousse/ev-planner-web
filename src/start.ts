import '@fontsource/outfit/latin-ext-400.css';
import '@fontsource/outfit/latin-ext-500.css';
import '@fontsource/outfit/latin-ext-600.css';
import '@fontsource/outfit/latin-400.css';
import '@fontsource/outfit/latin-500.css';
import '@fontsource/outfit/latin-600.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { App, type Env } from './app';
import { PAGE } from './page';
import { icon } from './ui/look';

export function start(env: Env): App {
  const root = document.createElement('div');
  root.id = 'app';
  root.innerHTML = PAGE.replace(/\{(\w+)\}/g, (_, n) => icon(n));
  document.body.append(root);
  if (env.preview) { const p = root.querySelector<HTMLElement>('#preview')!; p.textContent = `${env.preview} `; p.insertAdjacentHTML('beforeend', '<a href="https://mjyousse.github.io/ev-planner-web/" target="_blank" rel="noopener">Open the full site</a> for street addresses.'); p.hidden = false; }
  return new App(env);
}
