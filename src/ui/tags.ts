/** Where each road's miles go on the map: beside a stretch the road has to itself, off the stops and off the lines. Screen pixels. */
export interface Box { x: number; y: number; w: number; h: number }
export type Px = [number, number];

const hit = (a: Box, b: Box, gap = 4) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
const away = ([x, y]: Px, b: Box) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));

/** A line as evenly spaced spots, so a long straight stretch counts as much as a winding one. Only what's on screen. */
export function spots(line: Px[], view: Box, step = 7): Px[] {
  const out: Px[] = [];
  const seen = ([x, y]: Px) => x >= view.x && x <= view.x + view.w && y >= view.y && y <= view.y + view.h;
  let left = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // Far off screen there's nothing to place, however long the line is there.
    if (d > 4000 || (Math.max(a[0], b[0]) < view.x || Math.min(a[0], b[0]) > view.x + view.w || Math.max(a[1], b[1]) < view.y || Math.min(a[1], b[1]) > view.y + view.h)) { left = 0; continue; }
    for (; left < d; left += step) { const p: Px = [a[0] + ((b[0] - a[0]) * left) / d, a[1] + ((b[1] - a[1]) * left) / d]; if (seen(p)) out.push(p); }
    left -= d;
  }
  return out;
}

/** A spot right beside the road for each small sign, off everything in `taken`. Undefined where there's no room. */
export function placeSigns(signs: { at: Px; w: number; h: number }[], road: Px[], taken: Box[], view: Box): (Box | undefined)[] {
  const line = spots(road, view, 5), used = [...taken];
  return signs.map(({ at, w, h }) => {
    let best: Box | undefined, least = Infinity;
    for (const gap of [7, 14]) for (const [sx, sy] of [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]]) {
      const box = { x: at[0] - w / 2 + sx * (w / 2 + gap), y: at[1] - h / 2 + sy * (h / 2 + gap), w, h };
      if (box.x < view.x + 4 || box.y < view.y + 4 || box.x + w > view.x + view.w - 4 || box.y + h > view.y + view.h - 4 || used.some((u) => hit(box, u, 3))) continue;
      const cost = line.reduce((n, p) => n + (away(p, box) < 4 ? 1 : 0), 0) * 3 + gap / 7 + (sx && sy ? 0.5 : 0);
      if (cost < least) { least = cost; best = box; }
    }
    if (best) used.push(best);
    return best;
  });
}

/**
 * A place for each road's label, in the order of `roads`, the chosen one first: the spot on its road and the label's box. Undefined for a road
 * that isn't on screen or never leaves the others.
 */
export function placeTags(roads: { line: Px[]; w: number; h: number }[], stops: Box[], view: Box): ({ at: Px; box: Box } | undefined)[] {
  const lines = roads.map((r) => spots(r.line, view)), taken: Box[] = [];
  return roads.map((r, k) => {
    const mine = lines[k];
    let rest = lines.flatMap((l, i) => (i === k ? [] : l));
    // The chosen road keeps its label where another one runs along with it. Only their own stretches count as others.
    if (!k) rest = rest.filter((p) => !mine.some((q) => Math.abs(p[0] - q[0]) < 14 && Math.abs(p[1] - q[1]) < 14));
    let best: { at: Px; box: Box } | undefined, least = Infinity;
    const every = Math.max(1, Math.floor(mine.length / 60));
    for (let i = Math.floor(every / 2); i < mine.length; i += every) {
      const at = mine[i];
      const alone = rest.reduce((d, p) => Math.min(d, Math.hypot(p[0] - at[0], p[1] - at[1])), 90);
      if (alone < 14) continue;
      for (const gap of [11, 28]) for (const [sx, sy] of [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]]) {
        const box = { x: at[0] - r.w / 2 + sx * (r.w / 2 + gap), y: at[1] - r.h / 2 + sy * (r.h / 2 + gap), w: r.w, h: r.h };
        if (box.x < view.x + 6 || box.y < view.y + 6 || box.x + box.w > view.x + view.w - 6 || box.y + box.h > view.y + view.h - 6) continue;
        if (stops.some((s) => hit(box, s)) || taken.some((s) => hit(box, s, 10))) continue;
        // A label that sits nearer to another road would read as that road's.
        const other = rest.reduce((d, p) => Math.min(d, away(p, box)), 60);
        if (other < 14) continue;
        const under = mine.reduce((n, p) => n + (away(p, box) < 5 ? 1 : 0), 0);
        const cost = under * 12 + (90 - alone) + (60 - other) + Math.abs(i / mine.length - 0.5) * 30 + (sx && sy ? 6 : 0) + (gap > 11 ? 25 : 0);
        if (cost < least) { least = cost; best = { at, box }; }
      }
    }
    if (best) taken.push(best.box);
    return best;
  });
}
