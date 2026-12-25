import type { Place, Services } from '../services/net';
import { loadRecents } from '../store';
import { esc } from '../format';
import { icon } from './look';

/** A search box with a list under it. Arrow keys, Enter and Escape work like people expect. */
export function searchBox(o: { services: Services; label: string; placeholder: string; value?: string; near?: () => { lat: number; lon: number } | undefined; here?: boolean; pick: (p: Place) => void; cancel?: () => void }): HTMLElement {
  const box = document.createElement('div');
  const id = `s${Math.random().toString(36).slice(2, 8)}`;
  box.className = 'search';
  box.innerHTML = `<input type="text" role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="${id}" aria-label="${esc(o.label)}" placeholder="${esc(o.placeholder)}" autocomplete="off" spellcheck="false" enterkeyhint="search" value="${esc(o.value ?? '')}"><ul id="${id}" role="listbox" hidden></ul>`;
  const input = box.querySelector('input')!, list = box.querySelector('ul')!;
  let rows: { p?: Place; here?: boolean; text: string; sub: string }[] = [], on = -1, timer = 0, ask: AbortController | undefined, picked = false, stale = false, enter = false;

  const draw = (message?: string) => {
    list.innerHTML = rows.map((r, i) => `<li role="option" id="${id}-${i}" aria-selected="${i === on}" data-i="${i}">${icon(r.here ? 'here' : 'pin')}<span><b>${esc(r.text)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span></li>`).join('') + (message ? `<li class="none">${esc(message)}</li>` : '');
    list.hidden = !rows.length && !message;
    input.setAttribute('aria-expanded', String(!list.hidden));
    if (on >= 0) input.setAttribute('aria-activedescendant', `${id}-${on}`); else input.removeAttribute('aria-activedescendant');
  };
  const recents = () => {
    stale = false;
    rows = [...(o.here && navigator.geolocation ? [{ here: true, text: 'Where I am now', sub: '' }] : []), ...loadRecents().map((p) => ({ p, text: p.name, sub: p.detail }))];
    on = -1; draw();
  };
  const look = async () => {
    const q = input.value.trim();
    ask?.abort();
    if (q.length < 2) return recents();
    ask = new AbortController();
    const mine = ask;
    stale = true;
    if (!rows.some((r) => r.p) || list.hidden) { rows = []; on = -1; draw('Searching'); }
    try {
      const found = await o.services.search(q, o.near?.(), mine.signal, enter);
      if (mine.signal.aborted) return;
      rows = found.map((p) => ({ p, text: p.name, sub: p.detail })); on = rows.length ? 0 : -1; stale = false;
      if (enter && rows.length) { enter = false; return choose(0); }
      const asked = enter;
      enter = false;
      draw(rows.length ? undefined : asked ? 'Nothing found. Try the street with its town, like 1100 Congress Ave, Austin.' : 'Nothing yet. Press Enter to search everywhere.');
    } catch { if (!mine.signal.aborted) { rows = []; stale = enter = false; draw('Search didn’t answer. Try again, or click the spot on the map.'); } }
  };
  const choose = (i: number) => {
    const r = rows[i];
    if (!r) return;
    if (r.here) {
      draw('Finding you');
      navigator.geolocation.getCurrentPosition(async (g) => { picked = true; o.pick(await o.services.nameOf({ lat: g.coords.latitude, lon: g.coords.longitude })); }, () => { rows = []; draw('The browser didn’t share your location. Type a place instead.'); }, { timeout: 10_000 });
      return;
    }
    picked = true; ask?.abort(); o.pick(r.p!);
  };
  input.addEventListener('input', () => { clearTimeout(timer); stale = true; enter = false; timer = window.setTimeout(look, 300); });
  input.addEventListener('focus', () => { input.select(); if (!input.value || input.value === (o.value ?? '')) recents(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (rows.length) { e.preventDefault(); on = (on + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length; draw(); list.children[on]?.scrollIntoView({ block: 'nearest' }); } }
    else if (e.key === 'Enter') { e.preventDefault(); if (on >= 0 && !stale) choose(on); else if (input.value.trim().length > 1) { const waiting = enter; enter = true; if (!waiting) { clearTimeout(timer); void look(); } } }
    else if (e.key === 'Escape') { e.stopPropagation(); input.value = o.value ?? ''; picked = true; o.cancel?.(); }
  });
  list.addEventListener('pointerdown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => { const li = (e.target as HTMLElement).closest<HTMLElement>('[data-i]'); if (li) choose(+li.dataset.i!); });
  input.addEventListener('blur', () => setTimeout(() => { if (!picked && document.activeElement !== input) { list.hidden = true; input.setAttribute('aria-expanded', 'false'); if (o.value != null) o.cancel?.(); } }, 120));
  return box;
}
