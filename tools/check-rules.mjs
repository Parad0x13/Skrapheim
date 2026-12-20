// Checks the building rules, and rebuilds models/starter-2x1.json when run with --write.
// Run after update-game-data.bat: node tools/check-rules.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import './stability-checks.mjs'; // compares the editor with readings from the game
import { candidates, stability, problems, blocker, materials, settle, overlaps, costOf, PIECES, OFFSET, turnBy, data, turned } from '../public/model-snap.js';

const near = (c, at) => Math.hypot(c.pos[0] - at[0], c.pos[1] - at[1], c.pos[2] - at[2]) < .06;
/** Adds a piece the way a player would: only where the rules offer a spot. */
function put(parts, type, at, grade = 'stone', rot) {
  for (let turns = 0; turns < 4; turns++) {
    const c = candidates(type, parts, turns).find(c => near(c, at) && (rot === undefined || Math.abs(c.rot - rot) < 1));
    if (c) { parts.push({ ...c, grade }); return parts.at(-1); }
  }
  assert.fail(`${type} does not fit at ${at} rot ${rot}; offered: ${JSON.stringify(candidates(type, parts).map(c => [...c.pos, c.rot]))}`);
}
const pct = (parts, p) => Math.round(stability(parts)[parts.indexOf(p)] * 100);
const start = () => [{ type: 'foundation', pos: [0, .5, 0], rot: 0, grade: 'stone' }];
const E = [[0, .5, 1.5], [0, .5, -1.5], [1.5, .5, 0], [-1.5, .5, 0]];

// ---------- the side the game protects ----------
for (const t of ['wall', 'wall.doorway', 'wall.window', 'wall.half', 'wall.low'])
  assert(turnBy(OFFSET(t).q, data.pieces[t].hard)[2] > .99, `${t}: the hard side should face +z`);
// ---------- snapping ----------
{
  const p = start();
  const walls = candidates('wall', p);
  assert.equal(walls.length, 4);
  for (const w of walls) assert(w.pos[0] * Math.sin(w.rot * Math.PI / 180) + w.pos[2] * Math.cos(w.rot * Math.PI / 180) > 1, 'hard side faces out');
  assert.equal(candidates('wall', p, 1).find(c => near(c, E[0])).rot, 180, 'rotating flips a wall');
  assert.deepEqual([...new Set(candidates('foundation', p).map(c => c.pos[1]))].sort(), [.5, 2], 'foundations also step up by half a wall');
  assert.equal(candidates('floor', p).length, 0);
  assert.equal(new Set([0, 1, 2, 3].map(t => candidates('stairs.l', p, t)[0].rot)).size, 4, 'stairs turn four ways');
  assert.equal(candidates('door', p).length, 0);
  // triangles close up around a point without overlapping
  const hex = [{ type: 'foundation.triangle', pos: [0, .5, 0], rot: 0 }];
  for (let i = 0; i < 25; i++) hex.push(candidates('foundation.triangle', hex).find(c => c.pos[1] === .5));
  assert(!hex.some((a, i) => hex.some((b, j) => j > i && overlaps(a, b))));
}
// ---------- stability ----------
{
  const p = start(), w = E.map(e => put(p, 'wall', e));
  assert.equal(pct(p, p[0]), 100);
  const lone = start(); assert.equal(pct(lone, put(lone, 'wall', E[0])), 70);
  for (const x of w) assert.equal(pct(p, x), 86, 'four walls, read in the game on 2026-12-19');
  // read in the game on 2026-12-19
  const u = start(), mid = put(u, 'wall', E[0]), side = put(u, 'wall', E[2]);
  assert.deepEqual([pct(u, mid), pct(u, side)], [77, 77], 'two walls at a corner');
  const other = put(u, 'wall', E[3]);
  assert.deepEqual([pct(u, mid), pct(u, side), pct(u, other)], [84, 78, 78], 'three walls');
  const up = start(); put(up, 'wall', E[0]);
  assert.equal(pct(up, put(up, 'wall', [0, 3.5, 1.5])), 49, 'a wall on a wall');
  const low = start(); assert.equal(pct(low, put(low, 'wall.low', E[0])), 90);
  const floor = put(p, 'floor', [0, 3.5, 0]);
  assert.deepEqual([pct(p, floor), pct(p, w[0])], [87, 86], 'a floor on four walls, read in the game on 2026-12-19');
  const above = start(); E.forEach(e => put(above, 'wall', e)); put(above, 'floor', [0, 3.5, 0]);
  for (const x of E.map(e => put(above, 'wall', [e[0], 3.5, e[2]]))) assert.equal(pct(above, x), 74, 'second storey, read in the game on 2026-12-19');
  // each floor out from the walls is weaker, and the overhang has to end
  let x = 3, last = pct(p, floor);
  for (; candidates('floor', p).some(c => near(c, [x, 3.5, 0])); x += 3) {
    const f = put(p, 'floor', [x, 3.5, 0]), now = pct(p, f);
    assert(now < last);
    last = now;
    if (now < 5) break;
  }
  assert(last < 5 && x <= 9, `overhang reached ${x} m`);
  assert(problems(p).some(q => /collapse/.test(q.text)));
  // a tower weakens with height and everything above a missing wall falls
  const t = start(); let wall;
  for (let y = .5, prev = 101; y < 10; y += 3) { wall = put(t, 'wall', [0, y, 1.5]); const now = pct(t, wall); assert(now < prev); prev = now; }
  t.splice(1, 1);
  assert(stability(t).slice(1).every(v => v === 0));
}
// ---------- collisions ----------
{
  const p = start(); for (const e of E) put(p, 'wall', e);
  const tc = { type: 'cupboard', pos: [0, .6, 0], rot: 0 };
  assert.equal(blocker(tc, p), null);
  assert.equal(blocker({ ...tc, pos: [1.2, .6, 0] }, p)?.type, 'wall');
  assert.equal(blocker({ ...tc, pos: [0, .6, .97] }, p), null, 'may stand right against a wall');
  p.push(tc);
  assert.equal(blocker({ type: 'box.large', pos: [0, .6, .5], rot: 0 }, p)?.type, 'cupboard');
  assert.equal(blocker({ type: 'box.small', pos: [.9, .6, 1], rot: 0 }, p), null);
  assert.equal(blocker({ type: 'box', pos: [0, .6, 0], rot: 0 }, p), null, 'plain shapes never block');
  assert.equal(blocker({ type: 'stairs.u', pos: [0, .6, 0], rot: 0, grade: 'stone' }, p)?.type, 'cupboard');
}
// ---------- the rotate key ----------
{
  const spin = (type, extra = {}) => turned({ type, pos: [0, .6, 0], rot: 0, ...extra }, []).part?.rot;
  for (const t of ['cupboard', 'box.large', 'box.small', 'furnace', 'autoturret', 'workbench', 'sleepingbag', 'stairs.l', 'stairs.u']) assert.equal(spin(t), 270, `${t} turns a quarter`);
  for (const t of ['wall', 'door', 'door.garage']) assert.equal(spin(t), 180);
  for (const t of ['foundation', 'floor', 'roof', 'roof.triangle']) assert.equal(spin(t), undefined);
  assert.deepEqual(spin('box', { rot: [10, 0, 5] }), [10, 270, 5]);
  const bench = { type: 'workbench', pos: [0, .6, 0], rot: 0 }, side = { type: 'box.small', pos: [0, .6, .85], rot: 0 };
  assert.equal(blocker(bench, [side]), null);
  assert.match(turned(bench, [bench, side]).why, /small box/);
}
// ---------- triangle roofs ----------
{
  const t = [{ type: 'foundation.triangle', pos: [0, .5, 0], rot: 0, grade: 'stone' }];
  for (let i = 0; i < 3; i++) t.push({ ...candidates('wall', t)[0], grade: 'stone' });
  const tops = (type, list) => [0, 1].flatMap(n => candidates(type, list, n)).filter(c => c.pos[1] === 3.5), over = c => Math.hypot(c.pos[0], c.pos[2]) < .01;
  const r = { ...tops('roof.triangle', t).find(over), grade: 'stone' }, all = [...t, r];
  assert(r.type, 'fits over a triangle room');
  assert(!tops('roof.triangle', all).some(over), 'only one roof fits over it');
  const foot = c => { const a = c.rot * Math.PI / 180, d = c.type === 'roof' ? 1.5 : Math.sqrt(3) / 2; return [c.pos[0] - Math.sin(a) * d, c.pos[2] - Math.cos(a) * d]; };
  const on = c => Math.abs((c.rot - r.rot + 540) % 360 - 180) < 1 && Math.hypot(foot(c)[0] - foot(r)[0], foot(c)[1] - foot(r)[1]) < .05;
  assert(tops('roof', t).some(on) && !tops('roof', all).some(on), 'no square roof through a triangle one');
  assert(stability(all).at(-1) > .05 && !problems(all).length);
  assert.deepEqual(costOf(r), [['wood', 25], ['stones', 150]]);
}
// ---------- costs ----------
assert.deepEqual(costOf({ type: 'wall.doorway', grade: 'stone' }), [['wood', 35], ['stones', 210]]);
assert.deepEqual(costOf({ type: 'floor.triangle', grade: 'armored' }), [['wood', 13], ['metal.refined', 7]]);
assert.deepEqual(costOf({ type: 'door', grade: 'metal' }), [['metal.fragments', 150]]);
for (const type of ['wall.half', 'wall']) { // a raised foundation cannot go down where a wall stands, nor a wall stand there later
  const low = { type: 'foundation', pos: [0, 0, 0], rot: 0, grade: 'stone' }, wall = { type, pos: [0, 0, 1.5], rot: 0, grade: 'stone' }, at = (t, parts) => candidates(t, parts).filter(c => Math.abs(c.pos[0]) < .1 && c.pos[2] > 1.2).map(c => c.pos[1]).sort().join();
  for (const base of ['foundation', 'foundation.triangle']) { assert.equal(at(base, [low]), '0,1.5'); assert.equal(at(base, [low, wall]), '0'); }
  const high = { type: 'foundation', pos: [0, 1.5, 3], rot: 0, grade: 'stone' };
  assert.equal(at(type, [low, high]).split(',')[0], '1.5'); // only on top of the raised one
  assert.equal(problems([low, wall, high]).length, 1);
}
{ // a double door hangs in a wall frame, and not together with a garage door
  const b = [{ type: 'foundation', pos: [0, .5, 0], rot: 0, grade: 'stone' }]; put(b, 'wall.frame', [0, .5, 1.5], 'stone');
  put(b, 'door.double', [0, .5, 1.5], 'metal');
  assert.equal(candidates('door.garage', b).length, 0); assert.equal(candidates('door.double', b).length, 0); assert.equal(problems(b).length, 0);
  assert.deepEqual(costOf(b.at(-1)), [['metal.fragments', 200]]);
}
for (const type of ['embrasure.h', 'embrasure.v']) { // an embrasure covers a window, with or without bars, but only one of them fits
  const b = [{ type: 'foundation', pos: [0, .5, 0], rot: 0, grade: 'stone' }]; put(b, 'wall.window', [0, .5, 1.5], 'stone'); put(b, type, [0, .5, 1.5], 'metal');
  for (const t of ['embrasure.h', 'embrasure.v']) assert.equal(candidates(t, b).length, 0);
  put(b, 'bars', [0, .5, 1.5], 'metal'); assert.equal(candidates('bars', b).length, 0); assert.equal(problems(b).length, 0);
  assert.ok(costOf(b.find(p => p.type === type)).length); assert.equal(settle(b.filter(p => p.type !== 'wall.window'), b).left.length, 1);
}
{ // bars hang in a window, only there and only once, and come down with it
  const b = [{ type: 'foundation', pos: [0, .5, 0], rot: 0, grade: 'stone' }]; put(b, 'wall.window', [0, .5, 1.5], 'stone'); put(b, 'wall', [0, .5, -1.5], 'stone');
  const spot = candidates('bars', b);
  assert.equal(spot.length, 1); assert.deepEqual(spot[0].pos, [0, .5, 1.5]);
  put(b, 'bars', [0, .5, 1.5], 'metal');
  assert.equal(candidates('bars', b).length, 0); assert.equal(problems(b).length, 0); assert.deepEqual(costOf(b.at(-1)), [['metal.fragments', 25]]);
  assert.equal(problems(b.filter(p => p.type !== 'wall.window')).length, 1);
  assert.equal(settle(b.filter(p => p.type !== 'wall.window'), b).left.some(p => p.type === 'bars'), false);
}

// ---------- the example base, built only with legal moves ----------
const s = start();
put(s, 'foundation', [3, .5, 0]); put(s, 'foundation.triangle', [5.366, .5, 0]);
put(s, 'wall', [0, .5, 1.5], 'stone', 0); put(s, 'wall', [0, .5, -1.5], 'stone', 180); put(s, 'wall', [-1.5, .5, 0], 'stone', 270);
put(s, 'wall.doorway', [1.5, .5, 0], 'stone', 90); put(s, 'wall', [3, .5, 1.5], 'stone', 0); put(s, 'wall', [3, .5, -1.5], 'stone', 180);
put(s, 'wall.doorway', [4.5, .5, 0], 'stone', 90); put(s, 'wall.doorway', [5.799, .5, .75], 'stone', 30); put(s, 'wall', [5.799, .5, -.75], 'stone', 150);
put(s, 'floor', [0, 3.5, 0]); put(s, 'floor', [3, 3.5, 0]); put(s, 'floor.triangle', [5.366, 3.5, 0]);
for (const at of [[1.5, .5, 0], [4.5, .5, 0], [5.799, .5, .75]]) put(s, 'door', at, 'metal');
assert.equal(candidates('door', s).length, 0);
s.push({ type: 'cupboard', pos: [-.85, .6, 0], rot: 90 }, { type: 'box.large', pos: [3, .6, -.85], rot: 0 }, { type: 'sleepingbag', pos: [3.2, .6, .9], rot: 90 });
assert.deepEqual(problems(s), []);
assert(s.every(p => PIECES[p.type]));
const t0 = performance.now(), big = [];
for (let x = 0; x < 10; x++) for (let z = 0; z < 10; z++) for (const p of start().concat(E.map((e, i) => ({ type: 'wall', pos: e, rot: [0, 180, 90, 270][i], grade: 'stone' })))) big.push({ ...p, pos: [p.pos[0] + x * 3, .5, p.pos[2] + z * 3] });
stability(big); candidates('wall', big); candidates('floor', big);
console.log(`All rules pass. Starter: ${s.length} parts, weakest ${Math.round(Math.min(...stability(s).filter(v => v !== null)) * 100)}%, ${materials(s).map(([i, n]) => `${n} ${i}`).join(', ')}. ${big.length} parts took ${Math.round(performance.now() - t0)} ms.`);
if (process.argv.includes('--write')) {
  const file = new URL('../models/starter-2x1.json', import.meta.url), { title, summary } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, `{\n"title": ${JSON.stringify(title)},\n"summary": ${JSON.stringify(summary)},\n"parts": [\n${s.map(p => JSON.stringify(p)).join(',\n')}\n]}\n`);
}
