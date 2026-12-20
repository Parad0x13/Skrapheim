// What changed between two builds, such as two MARK copies: node tools/diff-models.mjs mark-a mark-b [--write <id>]
// --write puts the new pieces in models/<id>.json, on their own.
import fs from 'node:fs';
import { PIECES } from '../public/model-snap.js';

const file = id => new URL(`../models/${id}.json`, import.meta.url), read = id => JSON.parse(fs.readFileSync(file(id), 'utf8')).parts;
const [a, b, flag, out] = process.argv.slice(2), old = read(a), now = read(b);
const place = p => JSON.stringify([p.type, p.pos, p.rot]), whole = p => JSON.stringify([place(p), p.grade, p.size, p.color, !!p.open]);
const was = new Map(old.map(p => [place(p), p])), is = new Map(now.map(p => [place(p), p]));
const added = now.filter(p => !was.has(place(p))), gone = old.filter(p => !is.has(place(p))), changed = now.filter(p => was.has(place(p)) && whole(was.get(place(p))) !== whole(p));
const line = p => `  ${p.grade ?? ''} ${PIECES[p.type]?.name ?? p.type} at ${p.pos.join(', ')} turned ${p.rot}`;
for (const [title, list] of [['Added', added], ['Removed', gone], ['Changed', changed]]) {
  console.log(`${title}: ${list.length}`);
  for (const p of list) console.log(line(p) + (title === 'Changed' ? `${p.open ? ', open' : ''}, was ${was.get(place(p)).grade}${was.get(place(p)).open ? ', open' : ''}` : ''));
}
if (flag === '--write') fs.writeFileSync(file(out), `{\n"title": ${JSON.stringify(out)},\n"summary": ${JSON.stringify(`Built between ${a} and ${b}.`)},\n"parts": [\n${added.map(p => JSON.stringify(p)).join(',\n')}\n]}\n`);
