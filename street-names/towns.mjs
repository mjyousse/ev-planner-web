// Puts the records' town names right, in place: node towns.mjs <streets> <towns.json>
// Some counties write codes ("Atl"), post office branches ("Mesa Four Peaks") or a county where the town goes. A name that
// can't be read is left blank, and the site then shows the closest town.
import fs from 'node:fs';
import zlib from 'node:zlib';

const [dir, list] = process.argv.slice(2);
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(/^st /, 'saint ').replace(/^ft /, 'fort ').replace(/^mt /, 'mount ').trim();
const real = new Set(JSON.parse(fs.readFileSync(list, 'utf8')).map((t) => `${plain(t[0])}|${t[1]}`));
const CODES = { 'Atl|GA': 'Atlanta', 'Pra|AL': 'Prattville', 'Mar|AL': 'Marbury', 'Dea|AL': 'Deatsville', 'Pl|AL': '', 'Avl|AL': '', 'Th|AL': '', 'Ts|AL': '', 'He|AL': '', 'Dotha|AL': 'Dothan', 'Rgc|TX': 'Rio Grande City', 'Try|TX': '', 'Altu|CA': 'Alturas', 'Bak|CA': 'Bakersfield', 'Isv|CA': '', 'Teh|CA': 'Tehachapi', 'Sha|CA': 'Shafter', 'Fra|CA': '', 'Arv|CA': 'Arvin', 'Rid|CA': 'Ridgecrest', 'Was|CA': 'Wasco', 'Stb|CA': '', 'Gol|CA': 'Goleta', 'Moj|CA': 'Mojave', 'Bvl|CA': '', 'Lam|CA': 'Lamont', 'Iny|CA': 'Inyokern', 'Bod|CA': 'Bodfish', 'Mcf|CA': 'McFarland', 'McF|CA': 'McFarland', 'Del|CA': 'Delano', 'Hap|GA': 'Hapeville', 'Ept|GA': 'East Point', 'Ssp|GA': 'Sandy Springs', 'Pueb|CO': 'Pueblo', 'Spart|TN': 'Sparta', 'Bloss|PA': 'Blossburg', 'P|ME': '', 'Pg|NC': '', 'Nku Ky|KY': 'Highland Heights', 'Wilm|NC': '' };
// Arizona's records name the post office branch. Each of these has its ZIPs in one town.
for (const [town, branches] of Object.entries({
  'Fountain Hills': 'Scottsdale Fountain Hills', Phoenix: 'South Mountain,Daisy Mountain,Boulder Hills,Arcadia,Sunnyslope,Rio Salado,Sierra Adobe,Osborn,Pecos,Cactus,Washington,Shaw Butte,Capitol,Northwest Annex,Northeast,Cpu Karens Hallmark Cactus',
  Chandler: 'Ocotillo,Andersen Springs', Glendale: 'Arrowhead', Avondale: 'Avondale Goodyear', Maricopa: 'Maricopa Carrier Annex', 'Cave Creek': 'Cave Creek Carrier Annex', 'Arizona City': 'Cpu Arizona City',
})) for (const b of branches.split(',')) CODES[`${b}|AZ`] = town;
const JUNK = /[<>]|\d|incorporated|\b(county|co)$|^(county|rural|city|town|township|none|unknown|other)$|unorganized|\bnull\b/i;

export function fixed(town, state) {
  const code = CODES[`${town}|${state}`];
  if (code !== undefined) return code;
  if (!town || real.has(`${plain(town)}|${state}`)) return town;
  if (JUNK.test(town)) return '';
  const w = town.split(' '), known = (n) => real.has(`${plain(w.slice(0, n).join(' '))}|${state}`);
  // "Covington Ky" in Kentucky, "Vail Area", and a town's own "City" where the state's records add it to every name.
  if (w.length > 1 && w.at(-1).toUpperCase() === state) return w.slice(0, -1).join(' ');
  if (w.length > 1 && (/^(Area|Rural)$/.test(w.at(-1)) || (/^(City|Town)$/.test(w.at(-1)) && /^(MS|PA|WY|NC)$/.test(state))) && known(-1)) return w.slice(0, -1).join(' ');
  if (state === 'AZ' && /^(Mesa|Scottsdale|Tempe|Surprise|Laveen) /.test(town)) return w[0];
  return town;
}

const seen = new Map();
let files = 0;
for (const row of fs.readdirSync(dir)) for (const name of fs.readdirSync(`${dir}/${row}`)) {
  const path = `${dir}/${row}/${name}`, b = zlib.gunzipSync(fs.readFileSync(path)), size = b.readUInt32LE(0), head = JSON.parse(b.subarray(4, 4 + size).toString());
  let changed = false;
  head.t = head.t.map((said) => {
    const [town, state] = said.split('|'), now = fixed(town, state);
    if (now === town) return said;
    changed = true;
    seen.set(`${said} > ${now}`, (seen.get(`${said} > ${now}`) ?? 0) + 1);
    return `${now}|${state}`;
  });
  if (!changed) continue;
  const text = Buffer.from(JSON.stringify(head)), length = Buffer.alloc(4);
  length.writeUInt32LE(text.length);
  fs.writeFileSync(path, zlib.gzipSync(Buffer.concat([length, text, b.subarray(4 + size)]), { level: 9 }));
  files++;
}
console.log(files, 'files changed');
console.log([...seen.keys()].join('; '));
