import { moved } from '../store';

/**
 * Drag to reorder. The list passes only its place rows; everything between them folds away while one is held, so a long
 * trip fits on the screen and every row is a real spot to drop on.
 */
export function sortable(list: HTMLElement, o: { rows: () => HTMLElement[]; start: () => void; order: (order: number[]) => void; drop: (order: number[], to: number) => void; cancel: () => void }) {
  list.addEventListener('pointerdown', (down) => {
    const grip = (down.target as HTMLElement).closest?.('[data-grip]');
    if (!grip || down.button > 0) return;
    const row = grip.closest<HTMLElement>('[data-row]')!;
    const id = down.pointerId, y0 = down.clientY, grab = down.clientY - row.getBoundingClientRect().top;
    let on = false, rows: HTMLElement[] = [], tops: number[] = [], heights: number[] = [], from = 0, to = 0, order: number[] = [];
    down.preventDefault();
    const begin = () => {
      on = true;
      // Folding the rest away must not move the held row from under the pointer.
      const was = row.getBoundingClientRect().top;
      list.style.minHeight = `${list.offsetHeight}px`;
      list.classList.add('sorting');
      list.style.paddingTop = `${Math.max(0, was - row.getBoundingClientRect().top)}px`;
      rows = o.rows(); from = to = rows.indexOf(row); order = rows.map((_, i) => i);
      row.classList.add('held');
      const base = list.getBoundingClientRect().top;
      tops = rows.map((r) => r.getBoundingClientRect().top - base); heights = rows.map((r) => r.offsetHeight);
      o.start();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      if (!on) { if (Math.abs(e.clientY - y0) < 4) return; begin(); }
      e.preventDefault();
      const y = e.clientY - grab - list.getBoundingClientRect().top;
      row.style.transform = `translateY(${y - tops[from]}px)`;
      const middle = y + heights[from] / 2;
      let at = rows.findIndex((_, i) => middle < tops[i] + heights[i]);
      if (at < 0) at = rows.length - 1;
      if (at === to) return;
      to = at;
      order = moved(rows.map((_, i) => i), from, to);
      rows.forEach((r, i) => { if (i !== from) r.style.transform = i > from && i <= to ? `translateY(${-heights[from]}px)` : i < from && i >= to ? `translateY(${heights[from]}px)` : ''; });
      o.order(order);
    };
    const end = (drop: boolean) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', stop); removeEventListener('keydown', key, true);
      if (!on) return;
      rows.forEach((r) => { r.style.transform = ''; });
      row.classList.remove('held'); list.classList.remove('sorting');
      list.style.minHeight = list.style.paddingTop = '';
      if (drop && to !== from) o.drop(order, to); else o.cancel();
    };
    const up = (e: PointerEvent) => { if (e.pointerId === id) end(true); };
    const stop = (e: PointerEvent) => { if (e.pointerId === id) end(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } };
    addEventListener('pointermove', move, { passive: false }); addEventListener('pointerup', up); addEventListener('pointercancel', stop); addEventListener('keydown', key, true);
  });
}
