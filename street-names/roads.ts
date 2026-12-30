// Packs the open map's street names for places where the address records don't have the street: node roads.mjs <shard 0-3> <roads.tsv> <streets> <towns.json> <out>
import fs from 'node:fs';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { pieces, readSquare } from '../src/services/streets';

const [shard, grid, records, places, out] = [+process.argv[2], ...process.argv.slice(3)];
const towns = (JSON.parse(fs.readFileSync(places, 'utf8')) as [string, string, number, number][]);
const lived = new Set(towns.flatMap((t) => { const r = Math.floor(t[2] * 4), c = -Math.floor(t[3] * 4), s: string[] = []; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) s.push(`${r + a}/${c + b}`); return s; }));

/** Every street on record in a square, as the 1 km boxes it passes through and their neighbors. */
const boxes = (lat: number, lon: number) => [Math.floor(lat * 100), Math.floor(lon * 100)];
function known(row: number, col: number): Set<string> {
  const has = new Set<string>(), file = `${records}/${row}/${col}.bin`;
  if (!fs.existsSync(file)) return has;
  const b = zlib.gunzipSync(fs.readFileSync(file)), cores = new Map<string, string>();
  for (const s of readSquare(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer, row, -col)) {
    const core = cores.get(s.name) ?? pieces(s.name).core;
    cores.set(s.name, core);
    for (let k = 2; k < s.runs.length; k += k % 6 === 2 ? 2 : 4) {
      const [y, x] = boxes(s.runs[k], s.runs[k + 1]);
      for (let a = -1; a < 2; a++) for (let c = -1; c < 2; c++) has.add(`${core}|${y + a}|${x + c}`);
    }
  }
  return has;
}

const varint = (v: number, to: number[]) => { while (v > 127) { to.push((v & 127) | 128); v = Math.floor(v / 128); } to.push(v); };
const zig = (v: number) => (v < 0 ? -v * 2 - 1 : v * 2);
let key = '', names: string[] = [], spots: [number, number][][] = [], has = new Set<string>(), files = 0, bytes = 0, streets = 0;
function flush() {
  if (!names.length) return;
  const [row, col] = key.split('/').map(Number), body: number[] = [], none = names.map(() => 0);
  for (const at of spots) {
    varint(at.length, body);
    let y = 0, x = 0;
    // House number 0 stands for no houses on record, so the street has a place but never claims an address.
    for (const [py, px] of at) { const v = Math.round((py - row / 4) * 5000), h = Math.round((px + col / 4) * 5000); body.push(0, 0); varint(zig(v - y), body); varint(zig(h - x), body); y = v; x = h; }
  }
  const head = Buffer.from(JSON.stringify({ t: ['|'], z: [''], n: names.join('\n'), a: none, b: none })), size = Buffer.alloc(4);
  size.writeUInt32LE(head.length);
  const z = zlib.gzipSync(Buffer.concat([size, head, Buffer.from(body)]), { level: 9 });
  fs.mkdirSync(`${out}/${row}`, { recursive: true });
  fs.writeFileSync(`${out}/${key}.bin`, z);
  files++; bytes += z.length; streets += names.length; names = []; spots = [];
}
for await (const line of readline.createInterface({ input: fs.createReadStream(grid) })) {
  const [r, c, name, pts] = line.split('\t'), here = `${r}/${c}`;
  if ((+r * 7 + +c) % 4 !== shard || !lived.has(here)) continue;
  if (here !== key) { flush(); key = here; has = known(+r, +c); }
  const core = pieces(name).core;
  if (!core) continue;
  const at = pts.split(' ').map((q) => q.split(',').map((v) => (+v + 0.5) / 500) as [number, number]).filter(([y, x]) => { const [a, b] = boxes(y, x); return !has.has(`${core}|${a}|${b}`); });
  if (at.length) { names.push(name); spots.push(at); }
}
flush();
console.log({ shard, files, streets, MB: Math.round(bytes / 1e5) / 10 });
