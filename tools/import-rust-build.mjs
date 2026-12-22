// Turns a build saved from Rust (its CopyPasteEntityInfo format, for example clipboard.data) into a model.
//   node tools/import-rust-build.mjs <file> <model id> [title]
// Pieces the editor does not have become purple placeholder shapes. Never overwrites a model.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PIECES, OFFSET, turnBy, stability, problems } from '../public/model-snap.js';

const [file, id, title = 'Imported build'] = process.argv.slice(2);
if (!file || !/^[a-z0-9-]+$/.test(id ?? '')) throw new Error('Usage: node tools/import-rust-build.mjs <file> <model id> [title]');

// ---------- the game's names: an id is the start of the MD5 of the prefab's path ----------
const known = new Map(), B = 'assets/prefabs/building/', D = 'assets/prefabs/deployable/';
const add = (path, type, more = {}) => known.set(createHash('md5').update(path + '.prefab').digest().readUInt32LE(0), { type, ...more });
for (const n of ['foundation', 'foundation.triangle', 'wall', 'wall.doorway', 'wall.window', 'wall.frame', 'wall.half', 'wall.low', 'floor', 'floor.triangle', 'floor.frame', 'floor.triangle.frame', 'roof', 'roof.triangle']) add(`assets/prefabs/building core/${n}/${n}`, n);
add('assets/prefabs/building core/stairs.l/block.stair.lshape', 'stairs.l');
add('assets/prefabs/building core/stairs.u/block.stair.ushape', 'stairs.u');
for (const [theirs, grade] of [['wood', 'wood'], ['metal', 'metal'], ['toptier', 'armored']]) {
  add(`${B}door.hinged/door.hinged.${theirs}`, 'door', { grade });
  add(`${B}door.double.hinged/door.double.hinged.${theirs}`, 'door.double', { grade });
  add(`${B}wall.window.bars/wall.window.bars.${theirs}`, 'bars', { grade });
}
add(`${B}wall.frame.garagedoor/wall.frame.garagedoor`, 'door.garage', { grade: 'metal' });
add(`${B}wall.window.embrasure/shutter.metal.embrasure.a`, 'embrasure.h', { grade: 'metal' });
add(`${B}wall.window.embrasure/shutter.metal.embrasure.b`, 'embrasure.v', { grade: 'metal' });
add(`${B}floor.ladder.hatch/floor.ladder.hatch`, 'hatch', { grade: 'metal' });
add(`${B}floor.ladder.hatch.toptier/floor.ladder.hatch.toptier`, 'hatch', { grade: 'armored' });
add(`${B}floor.triangle.ladder.hatch/floor.triangle.ladder.hatch`, 'hatch.triangle', { grade: 'metal' });
add(`${B}floor.ladder.hatch.toptier/floor.triangle.ladder.hatch.toptier`, 'hatch.triangle', { grade: 'armored' });
add(`${D}tool cupboard/cupboard.tool.deployed`, 'cupboard');
add(`${D}woodenbox/woodbox_deployed`, 'box.small');
add(`${D}large wood storage/box.wooden.large`, 'box.large');
add(`${D}tier 1 workbench/workbench1.deployed`, 'workbench');
add(`${D}furnace/furnace`, 'furnace');
add(`${D}single shot trap/guntrap.deployed`, 'guntrap');
add(`${D}sleeping bag/sleepingbag_leather_deployed`, 'sleepingbag');
add('assets/prefabs/npc/autoturret/autoturret_deployed', 'autoturret');
const COLOR = '#a050d0';
add('assets/prefabs/building core/ramp/ramp', 'wedge', { stand: 'ramp', size: [3, 1.5, 3] });
add(`${B}wall.frame.fence/wall.frame.fence.gate`, 'box', { stand: 'fence gate', size: [2.8, 2.8, .1] });
add(`${D}locker/locker.deployed`, 'box', { stand: 'locker', size: [1, 2, .6] });
add('assets/prefabs/locks/keypad/lock.code', null, { stand: 'code lock' });

// ---------- the file: protobuf messages ----------
function read(buf) {
  let i = 0;
  const out = new Map();
  const int = () => { let n = 0n, s = 0n, c; do { if (i >= buf.length || s > 63n) throw new Error('This file is not in the format expected.'); c = buf[i++]; n |= BigInt(c & 127) << s; s += 7n; } while (c & 128); return Number(n); };
  while (i < buf.length) {
    const tag = int(), f = Math.floor(tag / 8), w = tag % 8;
    let v;
    if (w === 0) v = int();
    else if (w === 5) { v = buf.readFloatLE(i); i += 4; }
    else if (w === 1) { v = null; i += 8; }
    else if (w === 2) { const n = int(); if (i + n > buf.length) throw new Error('This file is cut short.'); v = buf.subarray(i, i += n); }
    else throw new Error('This file is not in the format expected.');
    out.has(f) ? out.get(f).push(v) : out.set(f, [v]);
  }
  return out;
}
const sub = (m, f) => { const v = m.get(f)?.[0]; return Buffer.isBuffer(v) ? read(v) : new Map(); };
const xyz = m => [1, 2, 3].map(f => m.get(f)?.[0] ?? 0);

const GRADE = ['twig', 'wood', 'stone', 'metal', 'armored'], OPEN = 8; // the game's grade numbers and its flag for an open door
const rad = d => d * Math.PI / 180, round = n => Math.round(n * 1e4) / 1e4 + 0;
const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];

const parts = [], stands = {}, unknown = {};
let tilted = 0;
for (const e of (read(readFileSync(file)).get(1) ?? []).map(read)) {
  const prefab = sub(e, 1).get(3)?.[0], k = known.get(prefab), base = sub(e, 2);
  if (!k) { unknown[prefab] = (unknown[prefab] ?? 0) + 1; continue; }
  if (k.stand) stands[k.stand] = (stands[k.stand] ?? 0) + 1;
  if (!k.type) continue;
  const [x, y, z] = xyz(sub(base, 1)), [ax, turn, az] = xyz(sub(base, 2));
  if ([ax, az].some(a => Math.abs(((a % 360) + 540) % 360 - 180) > .1)) tilted++;
  // the game's z runs the other way from ours, which also turns every angle round
  const q = [0, Math.sin(rad(-turn) / 2), 0, Math.cos(rad(-turn) / 2)];
  const off = PIECES[k.type].kind === 'shape' ? { p: [0, 0, 0], q: [0, 0, 0, 1] } : OFFSET(k.type), inv = [-off.q[0], -off.q[1], -off.q[2], off.q[3]];
  const ours = qmul(q, inv), d = turnBy(ours, off.p), n = turnBy(ours, [0, 0, 1]);
  if (k.stand === 'fence gate') n.splice(0, 3, ...turnBy(q, [1, 0, 0])); // hangs along the game's z, as walls do
  const p = { type: k.type, pos: [x - d[0], y - d[1], -z - d[2]], rot: round((Math.atan2(n[0], n[2]) * 180 / Math.PI + 360) % 360) };
  if (k.size) Object.assign(p, { size: k.size, color: COLOR });
  const grade = k.grade ?? (e.has(6) && !k.size ? GRADE[sub(e, 6).get(2)?.[0] ?? 0] : undefined);
  if (grade) p.grade = grade;
  if (PIECES[k.type].kind === 'door' && (base.get(3)?.[0] ?? 0) & OPEN) p.open = true;
  parts.push(p);
}
if (!parts.length) throw new Error('No building pieces found in this file.');

// lowest foundation at the usual height; the tallest crowd of pieces in the middle of the view
const bases = parts.filter(p => PIECES[p.type].base), low = Math.min(...(bases.length ? bases : parts).map(p => p.pos[1]));
const high = parts.filter(p => p.pos[1] > low + 4), crowd = high.length ? high : parts;
const mid = [0, 2].map(i => crowd.reduce((s, p) => s + p.pos[i], 0) / crowd.length);
for (const p of parts) p.pos = [p.pos[0] - mid[0], p.pos[1] - low + .5, p.pos[2] - mid[1]].map(round);

const summary = `Imported from a build saved in the game: ${parts.length} pieces.` + (Object.keys(stands).length ? ` Purple shapes stand in for pieces the editor does not have (${Object.keys(stands).filter(s => s !== 'code lock').join(', ')}).` : '');
writeFileSync(new URL(`../models/${id}.json`, import.meta.url), `{\n"title": ${JSON.stringify(title)},\n"summary": ${JSON.stringify(summary)},\n"parts": [\n${parts.map(p => JSON.stringify(p)).join(',\n')}\n]\n}\n`, { flag: 'wx' });
const s = stability(parts), counts = {};
for (const p of problems(parts, s)) counts[p.text] = (counts[p.text] ?? 0) + 1;
console.log({ parts: parts.length, stands, unknown, tilted, supported: s.filter(v => v !== null && v >= .05).length, structural: s.filter(v => v !== null).length, problems: counts });
