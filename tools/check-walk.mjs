// Checks the first person physics: node tools/check-walk.mjs. With the game's own collision shapes when they were read; --simple checks the simple ones.
import fs from 'node:fs';
import { BODY, aimAt, flyStep, inTheWay, tooHigh, walkStep, worldOf, swungOpen, useShapes } from '../public/walk.js';
import { roofJoins, PIECES, attached, blocker, candidates, deployAt, facing, problems, settle, stability } from '../public/model-snap.js';

const SHAPES = new URL('../public/game-assets/walk.json', import.meta.url), real = !process.argv.includes('--simple') && fs.existsSync(SHAPES);
if (real) useShapes(JSON.parse(fs.readFileSync(SHAPES)));
console.log(real ? "The game's own shapes" : 'Simple shapes');
const P = (type, x, y, z, rot = 0) => ({ type, pos: [x, y, z], rot, grade: 'stone' });
const F = P('foundation', 0, .5, 0);
/** Walks from a spot for some seconds. go: [x, z] direction. Returns the body, with the highest point reached. */
function walk(parts, [x, y, z], go, seconds, { speed = BODY.walk, jump = false, low = false } = {}) {
  const world = worldOf(parts), b = { x, y, z, vy: 0, low: false, ground: true, top: y };
  for (let t = 0; t < seconds; t += 1 / 120) { walkStep(b, { x: go[0] * speed, z: go[1] * speed, jump, low }, world, 1 / 120); b.top = Math.max(b.top, b.y); }
  return b;
}
let bad = 0;
const ok = (name, pass, b) => { if (!pass) bad++; console.log(pass ? 'ok  ' : 'FAIL', name, b ? `(${[b.x, b.y, b.z].map(v => v.toFixed(2)).join(', ')})` : ''); };
let b = walk([], [0, 0, 5], [0, -1], 2); ok('walks over open ground at walking speed', Math.abs(b.z - (5 - 2 * BODY.walk)) < .05 && b.y === 0, b);
b = walk([F], [0, 0, 4], [0, -1], 3); ok('a foundation stops a walk', b.z > 1.5 && b.y === 0, b);
b = walk([F], [0, 0, 4], [0, -1], .9, { jump: true }); ok('and can be jumped onto', b.y >= .5 && b.z < 2, b);
const on = walk([F], [0, .5, 0], [0, 0], 1); ok('stands on a foundation', on.ground && Math.abs(on.y - .5) < .11, on);
const Y = on.y;
b = walk([F, P('wall', 0, .5, 1.5)], [0, Y, 0], [0, 1], 3, { speed: BODY.run }); ok('a wall stops a run', b.z < .95 && b.z > .8, b);
b = walk([F, P('wall', 0, .5, 1.5)], [-1, Y, 0], [.7, .7], .8); ok('and lets you slide along it', b.x > .4, b);
b = walk([F, P('wall.doorway', 0, .5, 1.5)], [0, Y, 0], [0, 1], 1.5); ok('walks out through a doorway', b.z > 3 && b.y === 0, b);
b = walk([F, P('wall.doorway', 0, .5, 1.5), P('door', 0, .5, 1.5)], [0, Y, 0], [0, 1], 1.5); ok('a closed door stops you', b.z < 1.5, b);
b = walk([F, P('wall.low', 0, .5, 1.5)], [0, Y, 0], [0, 1], 2); ok('a low wall stops a walk', b.z < 1.5, b);
b = walk([F, P('wall.low', 0, .5, 1.5)], [0, Y, 0], [0, 1], 2, { jump: true }); ok('and can be jumped over', b.z > 2, b);
b = walk([F, P('wall', 0, .5, 1.5)], [0, Y, 0], [0, 1], 2, { jump: true }); ok('a wall is too high', b.z < 1.5, b);
{ // the jump up: from a foundation onto a floor on half walls next to it, 1.5 m higher
  const parts = [F, P('foundation', 0, .5, 3), P('wall.half', 0, .5, 1.5), P('wall.half', 0, .5, 4.5), P('floor', 0, 2, 3)], open = parts.filter(p => p.type !== 'wall.half');
  const hop = (list, from, speed) => { // one jump, walking on until it lands
    const q = { x: 0, y: Y, z: from, vy: 0, ground: true }, world = worldOf(list);
    walkStep(q, { x: 0, z: speed, jump: true }, world, 1 / 120);
    for (let n = 0; n < 240 && !q.ground; n++) walkStep(q, { x: 0, z: speed }, world, 1 / 120);
    return q;
  };
  const up = (...a) => Math.abs(hop(...a).y - 2.1) < .02;
  for (const [name, list] of [['on half walls', parts], ['with nothing under its edge', open]]) for (const speed of [BODY.walk, BODY.run]) {
    const from = [-.5, -.25, 0, .25, .5, .75, .95], made = from.filter(z => up(list, z, speed));
    ok(`jumps up to a floor ${name} at ${speed} m/s (from ${made.length} of ${from.length} starts)`, made.includes(.95));
  }
  { // from the ground into a doorway: the head must not catch on its top
    const door = worldOf([F, P('wall.doorway', 0, .5, 1.5)]), starts = [2.05, 2.2, 2.4, 2.6, 2.8, 3, 3.2], tries = [BODY.walk, BODY.run].map(speed => starts.filter(z => {
      const q = { x: 0, y: 0, z, vy: 0, ground: true };
      walkStep(q, { x: 0, z: -speed, jump: true }, door, 1 / 120);
      for (let n = 0; n < 180; n++) walkStep(q, { x: 0, z: -speed }, door, 1 / 120);
      return q.z < 1;
    }).length);
    ok(`one jump from the ground gets through a doorway (walking ${tries[0]} of 7 starts, running ${tries[1]})`, tries[0] >= 6 && tries[1] >= 4);
  }
  b = walk(parts, [0, Y, .5], [0, 1], 2); ok('but does not walk up', b.y < Y + .1, b);
  b = hop([F, P('foundation', 0, .5, 3), P('floor', 0, 2.2, 3)], .9, BODY.walk); ok('20 cm higher is out of reach', b.y < Y + .1, b);
}
b = walk([F, P('floor', 0, 3.5, 0)], [0, Y, 0], [0, 0], 1, { jump: true }); ok('jumping under a floor stays under it', b.top > Y + .5 && b.top + BODY.tall <= (real ? 3.48 : 3.41), b); // the game's floors are thinner than our simple ones
b = walk([F, P('floor', 0, 3.5, 0)], [0, 3.6, 0], [0, 1], 2); ok('walks off a floor and lands', b.y === 0 && b.z > 1.5, b);
b = walk([P('floor', 0, 1.8, 0)], [0, 0, 4], [0, -1], 3); ok('too low to walk under', b.z > 1.5, b);
b = walk([P('floor', 0, 1.8, 0)], [0, 0, 4], [0, -1], 4, { low: true, speed: BODY.crouch }); ok('but not to crouch under', b.z < 0, b);
for (const type of ['stairs.l', 'stairs.u']) { // try every start and direction: some path has to reach the top, and none may fall through the floor
  const s = { ...candidates(type, [F])[0], grade: 'stone' }, world = worldOf([F, s]);
  let best = 0, under = false;
  const seen = new Set(), queue = [];
  for (let a = -1.4; a <= 1.4; a += .2) for (const e of [1.1, -1.1]) queue.push([a, Y, e], [e, Y, a]);
  while (queue.length && best < 3.4) {
    const [x, y, z] = queue.pop(), k = [x, y, z].map(v => Math.round(v * 5)).join();
    if (seen.has(k)) continue;
    seen.add(k);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const q = { x, y, z, vy: 0, low: false, ground: true };
      for (let t = 0; t < 10; t++) walkStep(q, { x: dx * 2.8, z: dz * 2.8 }, world, 1 / 120);
      if (q.y < -.01) under = true;
      best = Math.max(best, q.y);
      if (q.ground && Math.abs(q.x) < 1.5 && Math.abs(q.z) < 1.5) queue.push([q.x, q.y, q.z]);
    }
  }
  ok(`${type} can be walked to the top`, best > 3.2 && !under); console.log('     highest', best.toFixed(2));
}
if (real) { // the game's shapes stand where our simple ones do, for every piece and turn
  const box = ({ prisms, tris }) => { const v = [...prisms.flatMap(p => p.poly.flatMap(([x, z]) => [[x, p.lo, z], [x, p.hi, z]])), ...tris.flat()]; return [0, 1, 2].flatMap(k => [Math.min(...v.map(q => q[k])), Math.max(...v.map(q => q[k]))]); };
  const off = []; // allowed: a foundation goes on under the ground and twig ones have legs that stick out, and a roof's edges and the garage door's roller stick out
  for (const [type, piece] of Object.entries(PIECES)) for (const grade of piece.grades ?? ['']) for (const rot of [0, 90, 37]) for (const swung of type === 'door.double' || type.startsWith('hatch') ? [false, true] : [false]) {
    const part = { type, grade, pos: [1, .5, 2], rot, swung, rolled: swung && type.startsWith('hatch') }, a = worldOf([part]);
    useShapes(null);
    const b = worldOf([part]);
    useShapes(JSON.parse(fs.readFileSync(SHAPES)));
    if (!b.prisms.length && !b.tris.length) continue;
    const most = Math.max(...box(a).map((v, i) => piece.base && i === 2 ? 0 : Math.abs(v - box(b)[i])));
    if (most > (type === 'hatch.triangle' ? .35 : piece.kind === 'roof' ? .8 : type === 'door.garage' || piece.base ? .4 : .25)) off.push(`${type}.${grade}@${rot}${swung ? ' open' : ''} ${most.toFixed(2)}`);
  }
  ok(`the game's shapes match the simple ones${off.length ? `: ${off.join(', ')}` : ''}`, !off.length);
}
for (const [frame, door, swings] of [['wall.frame', 'door.garage', 1], ['wall.frame', 'door.double', 1], ['wall.doorway', 'door', 1]]) for (const grade of PIECES[door].grades) {
  const at = { ...P(door, 0, .5, 1.5), grade }, base = [F, P(frame, 0, .5, 1.5)];
  const shut = walk([...base, at], [0, Y, 0], [0, 1], 2), open = walk([...base, swungOpen(at)], [0, Y, 0], [0, 1], 2);
  ok(`${door} ${grade}: shut stops you, open lets you out`, shut.z < 1.5 && open.z > 3, open);
}
for (const type of ['roof', 'roof.triangle']) for (const grade of PIECES[type].grades) { // up the slope, and across the seam between two
  const pair = [0, 3].map(x => ({ ...P(type, x, .5, 0), grade })), up = walk(pair, [.1, 1.2, -.9], [0, 1], .7), over = walk(pair, [.2, 1.9, -.3], [1, 0], type === 'roof' ? 1 : .2);
  ok(`${type} ${grade} can be walked`, up.top > 2.3 && (type !== 'roof' || (over.x > 2.5 && over.y > 1.4)), over);
}
{ // a triangle floor frame is open in the middle, a triangle floor is not
  const T = P('foundation.triangle', 0, .5, 0), on = type => walk([T, { ...P(type, 0, 3.5, 0), grade: 'stone' }], [0, 3.7, 0], [0, 0], 2).y;
  ok('you fall through a triangle floor frame, not through a triangle floor', on('floor.triangle.frame') < 1 && on('floor.triangle') > 3.5);
  const walls = [F, P('wall', 0, .5, 1.5)], spot = candidates('floor.triangle.frame', walls)[0], spots = candidates('floor.triangle', walls);
  ok('and it snaps where a triangle floor does', spots.length && candidates('floor.triangle.frame', walls).length === spots.length && !blocker({ ...spot, grade: 'stone' }, walls));
}
for (const [type, host, floor] of [['hatch', 'floor.frame', 'foundation'], ['hatch.triangle', 'floor.triangle.frame', 'foundation.triangle']]) for (const grade of PIECES[type].grades) {
  // a hatch lies in its frame in every direction; shut it carries you, open its ladder takes you up and down
  const base = [P(floor, 0, .5, 0), P(host, 0, 3.5, 0)], spots = candidates(type, base), all = new Set(Array.from({ length: PIECES[type].sides }, (_, n) => candidates(type, base, n)[0].rot)), at = { ...spots[0], grade }, name = `${type} ${grade}`;
  ok(`${name}: one place, ${PIECES[type].sides} ways`, spots.length === 1 && all.size === PIECES[type].sides && Math.hypot(at.pos[0], at.pos[2]) < .03 && !problems([...base, at]).some(p => p.index === 2));
  const outline = candidates(type, base, 0, true)[0].ways, look = facing(outline, [.3, -.95, 0], 0, [-.3, 5, 0], [0, 3.5, 0]); ok(`${name}: there is a choice of ways`, outline.length === PIECES[type].sides && outline.some(w => w.rot === look));
  for (let n = 0; n < PIECES[type].sides; n++) {
    const hatch = { ...candidates(type, base, n)[0], grade }, shut = worldOf([...base, hatch]), open = worldOf([...base, swungOpen(hatch)]), to = open.ladders[0].to, b = { x: 0, y: 3.8, z: 0, vy: 0, low: false, ground: true };
    const go = (world, body, seconds, want) => { for (let t = 0; t < seconds; t += 1 / 120) { walkStep(body, { x: 0, z: 0, ...want }, world, 1 / 120); if (want.until?.(body)) break; } return body; }, top = b => b.ground && b.y > 3.5;
    ok(`${name} at ${hatch.rot}: shut it carries you`, go(shut, { ...b }, 1, {}).y > 3.5);
    const hang = go(open, { ...b }, 1, {}), down = go(open, { ...hang }, 3, { climb: -2.5 }), rise = go(open, { ...down }, 3, { climb: 2.5, x: to[0] * 2.8, z: to[1] * 2.8, until: b => b.y > 3.4 });
    ok(`${name} at ${hatch.rot}: open you hang on the ladder, climb down and up again`, hang.y > 2 && hang.y < 3.6 && down.y < .7 && down.ground && rise.y > 3.4, rise);
    const off = [0, 90, -90, 180].map(d => { const r = d * Math.PI / 180, x = to[0] * Math.cos(r) - to[1] * Math.sin(r), z = to[0] * Math.sin(r) + to[1] * Math.cos(r), q = go(open, { ...rise }, 1.5, { climb: 2.5, x: x * 2.8, z: z * 2.8, until: top }); return top(q); });
    ok(`${name} at ${hatch.rot}: you can step off at the top`, off.some(Boolean)); if (!n) console.log('     ahead, left, right, back:', off.join(' '), 'hangs at', hang.y.toFixed(2));
    ok(`${name} at ${hatch.rot}: a jump lets go`, go(open, go(open, { ...hang }, .02, { jump: true }), .4, {}).y < hang.y - .5);
    ok(`${name} at ${hatch.rot}: walking past it you stay on the ground`, go(open, { ...down }, .5, { climb: 2.5, x: -to[0] * 2.8, z: -to[1] * 2.8 }).y < .7);
  }
}
{ // a window is climbed through when empty, not with an embrasure
  const base = [F, P('wall.window', 0, .5, 1.5)], go = list => walk(list, [0, Y, 0], [0, 1], 2, { jump: true, low: true }).z;
  ok('an embrasure keeps you in', go([...base, { ...P('embrasure.h', 0, .5, 1.5), grade: 'metal' }]) < 1.5); console.log('     an empty window, jumping crouched', go(base).toFixed(2));
}
{ // a floor halfway up full walls: nothing new snaps there, but the walls do hold it (the user's floor test)
  const walls = [[0, 1.5, 0], [1.5, 0, 90], [-1.5, 0, 270]].map(([x, z, r]) => P('wall', x, .5, z, r)), all = [F, ...walls, P('floor', 0, 2, 0)];
  ok('a floor halfway up the walls is attached', attached(F, all).length === all.length && stability(all).at(-1) > .05);
}
for (const rot of [0, 90, 180, 37]) { // an open door stops you from the side, and still leaves the doorway free
  const a = rot * Math.PI / 180, turn = (x, z) => [x * Math.cos(a) + z * Math.sin(a), z * Math.cos(a) - x * Math.sin(a)], at = (x, z) => { const [p, q] = turn(x, z); return [p, 0, q]; };
  const door = { ...P('door', 0, 0, 0, rot), grade: 'metal' }, open = [P('wall.doorway', 0, 0, 0, rot), swungOpen(door)], side = Math.sign((open[1].pos[0]) * Math.sin(a) + open[1].pos[2] * Math.cos(a));
  const across = (p, x0, dx) => { const q = walk(p, at(x0, side * .65), turn(dx, 0), 1.2); return q.x * Math.cos(a) - q.z * Math.sin(a); };
  ok(`an open door at ${rot} degrees blocks from both sides`, across(open, .4, -1) > -.15 && across(open, -1.9, 1) < -1 && across([open[0]], .4, -1) < -1.5);
  const q = walk(open, at(0, side * 3), turn(0, -side), 2); ok('and you can walk through the doorway', (q.x * Math.sin(a) + q.z * Math.cos(a)) * side < -1, q);
}
for (const speed of [BODY.walk, BODY.run]) { // up both flights and onto the floor at the top: no catching, and no jolts
  const world = worldOf([F, P('foundation', 0, .5, -3), { type: 'stairs.u', pos: [0, .6, 0], rot: 0, grade: 'stone' }, P('floor', 0, 3.5, -3)]), q = { x: .75, y: Y, z: -2.4, vy: 0, low: false, ground: true };
  let jolt = 0, slow = 0, n = 0;
  for (const [x, z] of [[.75, .8], [-.75, .8], [-.75, -3]]) for (let t = 0; t < 600 && Math.hypot(x - q.x, z - q.z) > .06; t++, n++) {
    const d = Math.hypot(x - q.x, z - q.z), was = [q.x, q.y, q.z];
    walkStep(q, { x: (x - q.x) / d * speed, z: (z - q.z) / d * speed }, world, 1 / 120);
    const went = Math.hypot(q.x - was[0], q.z - was[2]);
    if (went < speed / 120 * .9) slow++;
    jolt = Math.max(jolt, Math.abs(q.y - was[1]) / (speed / 120));
  }
  ok(`stairs go up smoothly at ${speed} m/s`, Math.abs(q.y - 3.6) < .02 && slow === 0 && jolt < 1.7, q); console.log(`     slowed ${slow} of ${n} steps, steepest ${jolt.toFixed(2)}`);
}
b = walk([F, P('roof', 0, .5, 0)], [0, 0, -4], [0, 1], 1.45, { jump: true }); console.log('     roof', b.x.toFixed(2), b.y.toFixed(2), b.z.toFixed(2));
const many = Array.from({ length: 400 }, (_, i) => P(i % 2 ? 'wall' : 'floor', (i % 20) * 3, .5, Math.floor(i / 20) * 3)), w = worldOf(many), t0 = performance.now(), q = { x: 5, y: 0, z: 5, vy: 0, ground: true };
for (let i = 0; i < 1200; i++) walkStep(q, { x: 1, z: 1 }, w, 1 / 120);
console.log(`     10 seconds in a base of 400 parts took ${(performance.now() - t0).toFixed(0)} ms`);
// the building plan
const look = (pitch, yaw = 0) => { const p = pitch * Math.PI / 180; return [-Math.sin(yaw) * Math.cos(p), Math.sin(p), -Math.cos(yaw) * Math.cos(p)]; };
const aim = (type, parts, eye, dir, yaw = 0) => aimAt(PIECES[type], candidates(type, parts), eye, dir, yaw);
let a = aim('foundation', [], [0, 1.5, 0], look(-10)); ok('a new foundation goes where the screenshot has it', Math.abs(a.pos[1] - .82) < .03 && Math.abs(a.pos[2] + 3.94) < .03 && a.rot === 0);
ok('and is refused too high or against another', tooHigh({ pos: [0, 4, 0] }) && blocker(P('foundation', 3.5, 1, 0), [F]) && !tooHigh(a) && !blocker(P('foundation', 4.6, .5, 0), [F]));
{ // the user's screenshot: a square on one side of a corner, where the next wall leaves only 30 degrees
  const tri = P('foundation.triangle', 0, .5, 2.366, 60), side = c => c.rot % 90 > 1, full = [F, tri];
  const squares = candidates('foundation', full).filter(c => c.pos[1] === .5), refused = squares.filter(c => blocker(c, full));
  // around a corner a square (90) and a triangle (60) leave 210: next to the triangle a square leaves 120, which is fine
  ok('squares around a square and a triangle are fine', squares.length === 5 && !refused.length, null);
  const two = [...full, { ...squares.find(side), grade: 'stone' }], next = candidates('foundation', two).filter(c => c.pos[1] === .5), no = next.filter(c => blocker(c, two));
  ok(`with 120 left at a corner, a square there is refused (${no.length} of ${next.length})`, no.length > 0);
  ok('a triangle still fits there', candidates('foundation.triangle', two).some(c => c.pos[1] === .5 && Math.hypot(c.pos[0] - no[0].pos[0], c.pos[2] - no[0].pos[2]) < 1.2 && !blocker(c, two)));
  const ring = [P('foundation.triangle', 0, .5, 0)];
  const apex = [0, -1.732]; // six triangles close a circle
  for (let n = 0; n < 5; n++) ring.push({ ...candidates('foundation.triangle', ring).find(c => c.pos[1] === .5 && Math.abs(Math.hypot(c.pos[0] - apex[0], c.pos[2] - apex[1]) - 1.732) < .02 && !blocker(c, ring)), grade: 'stone' });
  ok('six triangles close a circle', ring.every(p => p.pos) && !problems(ring).length);
}
a = aim('foundation', [F], [0, 2.1, 0], look(-28)); ok('next to a foundation it snaps', a && !a.loose && a.pos.join() === '0,0.5,-3');
a = aim('wall', [F], [0, 2.1, 0], look(-30)); ok('a wall goes on the edge looked at', a?.pos.join() === '0,0.5,-1.5');
a = aim('wall', [F], [0, 2.1, 0], look(-30, Math.PI / 2), Math.PI / 2); ok('and on the left edge when facing left', a?.pos.join() === '-1.5,0.5,0');
{ // the user's case: standing against one edge, with the dot on another
  const e = [-1.35, 2.1, .3], t = [.3, .6, -1.5], v = t.map((n, i) => n - e[i]), l = Math.hypot(...v);
  a = aimAt(PIECES.wall, candidates('wall', [F]), e, v.map(n => n / l), 0, l); ok('the edge under the dot wins over one you stand against', a?.pos.join() === '0,0.5,-1.5');
  // every edge of a 2 by 1 with a triangle, from many places
  const base = [F, P('foundation', 3, .5, 0), P('foundation.triangle', 0, .5, 2.366, 60)], spots = candidates('wall', base);
  let wrong = 0, tried = 0;
  for (const s of spots) for (const [x, z] of [[0, 0], [3, 0], [1.3, -1.2], [-1.3, 1.2], [0, 2], [4.2, 1]]) {
    const eye = [x, 2.1, z], to = [s.pos[0] - x, -1.5, s.pos[2] - z], far = Math.hypot(...to);
    if (far > 5) continue;
    tried++;
    if (aimAt(PIECES.wall, spots, eye, to.map(n => n / far), 0, far) !== s) wrong++;
  }
  ok(`looking straight at an edge always picks it (${tried} tries)`, tried > 30 && !wrong);
}
a = aim('foundation', [], [0, 1.5, 0], look(-40)); ok('aiming into the ground keeps a foundation at its lowest', a.pos[1] === 0 && !tooHigh(a));
ok('a wall needs something to stand on', aim('wall', [], [0, 1.5, 0], look(-10)) === null);
a = aim('floor', [F, P('wall', 0, .5, -1.5, 180)], [0, 2.1, 0], look(50)); ok('a floor goes on top of a wall', a?.pos[1] === 3.5);
ok('you cannot build through yourself', inTheWay(P('wall', 0, .5, -1.5), { x: 0, y: .6, z: -1.2 }) && !inTheWay(P('wall', 0, .5, -1.5), { x: 0, y: .6, z: 0 }) && !inTheWay(P('floor', 0, 3.5, 0), { x: 0, y: .6, z: 0 }));
// collapsing
const W = [P('wall', 0, .5, 1.5), P('wall', 0, .5, -1.5, 180)], roofed = [F, ...W, P('floor', 0, 3.5, 0), P('floor', 3, 3.5, 0)], names = r => r.fallen.map(p => p.type).sort().join();
ok('a supported build stays up', settle(roofed).fallen.length === 0 && settle(roofed).left.length === 5);
for (const rot of [0, 90, 213]) for (const side of [1, -1]) { // the half of the doorway looked at picks how a door hangs, from both sides
  const a = rot * Math.PI / 180, at = (x, z) => [Math.cos(a) * x + Math.sin(a) * z, 1.6, -Math.sin(a) * x + Math.cos(a) * z], spot = candidates('door', [P('wall.doorway', 0, .5, 0, rot)], 0, true)[0];
  const look = (x, turns = 0) => { const eye = at(.2, 2 * side), to = at(x, 0), d = to.map((v, i) => v - eye[i]), n = Math.hypot(...d); return facing(spot.ways, d.map(v => v / n), turns, eye, spot.pos); }, hinge = r => { const h = r * Math.PI / 180, v = [-.6 * Math.cos(h), .6 * Math.sin(h)]; return v[0] * Math.cos(a) - v[1] * Math.sin(a); };
  const l = look(-.4), r = look(.4);
  ok(`a door follows the half looked at (${rot}, side ${side}): hinge ${Math.sign(hinge(l)) === -1 ? 'on that half' : 'on the other half'}`, l !== r && look(-.05) === l && look(.05) === r && look(-.4, 1) === r && hinge(l) * hinge(r) < 0);
}
for (const rot of [0, 90, 213]) for (const side of [1, -1]) { // a double door and a garage door do the same in a wall frame: looking right opens towards you, left away, as in the user's screenshots
  const a = rot * Math.PI / 180, at = (x, z) => [Math.cos(a) * x + Math.sin(a) * z, 1.6, -Math.sin(a) * x + Math.cos(a) * z], frame = P('wall.frame', 0, .5, 0, rot), eye = at(.2, 2 * side);
  const hung = (type, x, turns = 0) => { const s = candidates(type, [frame], 0, true)[0], d = at(x, 0).map((v, i) => v - eye[i]), n = Math.hypot(...d); return { type, pos: s.pos, rot: facing(s.ways, d.map(v => v / n), turns, eye, s.pos), grade: 'metal' }; };
  const towards = door => { const pts = worldOf([swungOpen(door)]).prisms.flatMap(p => p.poly), mid = pts.reduce((s, [x, z]) => s + x * Math.sin(a) + z * Math.cos(a), 0); return Math.sign(mid) === side; };
  const right = .5 * side, left = -.5 * side; // to the right of the middle as you see it
  ok(`a double door opens towards you when you look right (${rot}, side ${side})`, towards(hung('door.double', right)) && !towards(hung('door.double', left)) && !towards(hung('door.double', right, 1)));
  ok('and a garage door turns with the half too', hung('door.garage', right).rot !== hung('door.garage', left).rot);
}
{ // roofs side by side join, and the filler between two triangle roofs holds you
  const roof = (x, z, rot) => ({ type: 'roof.triangle', pos: [x, .5, z], rot, grade: 'stone' }), a = roof(0, 0, 0), b = roof(3, 0, 0), both = [a, b];
  ok('two triangle roofs in a row join', roofJoins(a, both).join() === 'right,left.0.triangle' && roofJoins(b, both).join() === 'right.0.triangle,left' && roofJoins(a, [a]).join() === 'right,left');
  const spot = candidates('roof.triangle', [F, P('foundation.triangle', 0, .5, 1.5)]).length; ok('roofs still find their places', spot > 0);
  const over = (parts, x, z) => worldOf(parts).tris.filter(t => { const s = t.map((p, i) => { const q = t[(i + 1) % 3]; return (q[0] - p[0]) * (z - p[2]) - (q[2] - p[2]) * (x - p[0]); }); return s.every(v => v >= -1e-6) || s.every(v => v <= 1e-6); }).length;
  ok('the gap between them is closed', [1.2, 1.4, 1.6, 1.8].every(x => over(both, x, 1.2) >= 1) && over([a], 1.6, 1.2) === 0);
  for (const [turn, name] of [[60, '-60'], [-60, '60']]) { const r = turn * Math.PI / 180, e = Math.sqrt(3) / 2, c = roof(1.5 - (-1.5 * Math.cos(r) - e * Math.sin(r)), -e - (1.5 * Math.sin(r) - e * Math.cos(r)), turn); ok(`turned ${turn} degrees they join as ${name}`, roofJoins(a, [a, c])[1] === `left.${name}.triangle`); }
}
{ // deployable snapping
  const S = (type, x, y, z, rot = 0) => ({ type, pos: [x, y, z], rot, grade: 'stone' }), back = S('wall', 0, .5, -1.5), side = S('wall.low', -1.5, .5, 0, 90);
  const snap = (type, x, z, parts, turns = 0) => { const eye = [.1, 2.1, 1.2], d = [x - .1, -1.5, z - 1.2], n = Math.hypot(...d), all = [S('foundation', 0, .5, 0), ...parts], r = deployAt(type, all, eye, d.map(v => v / n), 180, { part: all[0], distance: n }, turns, true); return { type, ...r, hit: blocker({ type, ...r }, parts) }; };
  const near = (a, b) => Math.abs(a - b) < .002, flat = snap('box.large', .5, -.7, [back, side]), turned = snap('box.large', .5, -.4, [back, side], 1), corner = snap('box.small', -.7, -.9, [back, side]);
  ok('a box snaps flush to a wall', near(flat.pos[2], -1.4 + .523) && near(flat.pos[0], .5) && !flat.hit);
  ok('R turns it and it stays flush', near(turned.pos[2], -1.4 + .89 - .0017) && !turned.hit);
  ok('into a corner with a low wall', near(corner.pos[2], -1.4 + .372) && near(corner.pos[0], -1.4 + .4842 - .01) && !corner.hit);
  const tc = [0, 1, 2].map(n => snap('cupboard', .5, -.7, [back, side], n));
  ok('R turns a cupboard half way round', Math.abs(Math.abs(tc[1].rot - tc[0].rot) - 180) < .01 && tc[2].rot === tc[0].rot && !tc[1].hit);
  const row = snap('box.small', .4, -.9, [back, side, corner]);
  ok('and beside another box', near(row.pos[0] - corner.pos[0], .4842 * 2) && near(row.pos[2], corner.pos[2]) && !row.hit);
  for (const n of [0, 1, 2, 3]) { const f = snap('furnace', -.7, -.9, [back, side], n); ok(`a furnace fits a corner (turned ${n})`, !f.hit && !f.why); }
  const f1 = snap('furnace', .9, -.9, [back]), f2 = snap('furnace', -.2, -.95, [back, f1]);
  ok('and stands 1 cm from the next furnace', near(f1.pos[0] - f2.pos[0], .99) && near(f2.pos[2], f1.pos[2]) && !f2.hit);
  const deep = snap('box.large', -1.2, -.7, [back, side]);
  ok('aimed right into the corner it still stops at the wall', near(deep.pos[0], -1.4 + .523) && near(deep.pos[2], -1.4 + .89 - .0017 - .021) && !deep.hit);
  // a square and a triangle in one room, so a wall runs on into one at another angle (the user's screenshot)
  const room = [S('foundation', 0, .5, 0), S('wall', -1.5, .5, 0, 270), S('wall', 1.5, .5, 0, 90)];
  room.push({ ...candidates('foundation.triangle', room).find(c => Math.abs(c.pos[0]) < .1 && c.pos[2] < -1.5 && c.pos[1] === .5), grade: 'stone' });
  for (const c of candidates('wall', room)) if (c.pos[2] < -2) room.push({ ...c, grade: 'stone' });
  let tries = 0, stuck = 0;
  for (const type of ['box.large', 'box.small', 'cupboard', 'furnace']) for (const turns of [0, 1]) for (let x = -1.35; x <= 1.36; x += .15) for (let z = -2.4; z <= .6; z += .15) {
    const eye = [0, 2.1, .9], d = [x, -1.5, z - .9], n = Math.hypot(...d), at = r => ({ type, ...r }), go = snapOn => deployAt(type, room, eye, d.map(v => v / n), 180, { part: Math.abs(z) < 1.5 ? room[0] : room[3], distance: n }, turns, snapOn);
    if (Math.abs(x) > 1.35 - Math.max(0, -1.5 - z) / Math.sqrt(3) * 1.1) continue; // outside the room
    const r = go(true); if (!r || r.why) continue;
    tries++; if (blocker(at(r), room)) stuck++;
  }
  ok(`no box ends up in a wall of such a room (${tries} aims)`, stuck === 0);
  { // without Shift a deployable slides along the walls instead, and keeps the direction it was held in
    let all = 0, stuck = 0, turnedBy = 0, kept = 0, clear = 0, jump = 0;
    for (const type of ['box.large', 'box.small', 'cupboard', 'furnace', 'autoturret']) for (const yaw of [180, 200, 237]) for (let z = -2.2; z <= .6; z += .2) { let last = null;
      for (let x = -1.35; x <= 1.351; x += .05) {
        if (Math.abs(x) > 1.35 - Math.max(0, -1.5 - z) / Math.sqrt(3) * 1.1) { last = null; continue; }
        const eye = [0, 2.1, .9], d = [x, -1.5, z - .9], n = Math.hypot(...d), r = deployAt(type, room, eye, d.map(v => v / n), yaw, { part: Math.abs(z) < 1.5 ? room[0] : room[3], distance: n });
        if (!r) { last = null; continue; }
        all++; if (r.rot !== yaw) turnedBy++;
        if (blocker({ type, ...r }, room)) stuck++;
        if (!blocker({ type, pos: [x, .6, z], rot: yaw }, room)) { clear++; if (Math.hypot(r.pos[0] - x, r.pos[2] - z) < .06) kept++; }
        if (last) jump = Math.max(jump, Math.hypot(r.pos[0] - last[0], r.pos[2] - last[2]));
        last = r.pos;
      } }
    ok(`held freely it slides along walls (${all} aims, ${stuck} stuck, largest jump ${jump.toFixed(2)} m)`, stuck === 0 && turnedBy === 0);
    ok(`and stays where you point when there is room (${kept} of ${clear})`, kept === clear);
  }
  const tilted = deployAt('box.large', room, [0, 2.1, .9], (d => d.map(v => v / Math.hypot(...d)))([-1.1, -1.5, -2]), 180, { part: room[0], distance: Math.hypot(-1.1, 1.5, 2) }, 1, true);
  ok('a wall at another angle stops a box', !blocker({ type: 'box.large', ...tilted }, room) && near(tilted.pos[0], -1.4 + .89 - .0017) && tilted.pos[2] > -1.05);
}
for (const rot of [0, 90, 213]) { // a double door: shut it stops you, open you walk through the middle, and both halves stand on one side
  const f = rot * Math.PI / 180, spin = (x, z) => [x * Math.cos(f) + z * Math.sin(f), z * Math.cos(f) - x * Math.sin(f)], door = { ...P('door.double', 0, 0, 0, rot), grade: 'metal' }, frame = P('wall.frame', 0, 0, 0, rot);
  const walk = (parts, x) => { const [sx, sz] = spin(x, -2), [dx, dz] = spin(0, 2.8), b = { x: sx, y: 0, z: sz, vy: 0, low: false, ground: true }, w = worldOf(parts); for (let t = 0; t < 120; t++) walkStep(b, { x: dx, z: dz }, w, 1 / 60); return b.x * Math.sin(f) + b.z * Math.cos(f); };
  ok(`a double door stops you and lets you through (${rot})`, walk([frame, door], 0) < -.4 && walk([frame, swungOpen(door)], 0) > 2 && walk([frame, swungOpen(door)], .6) > 2);
  const prisms = worldOf([swungOpen(door)]).prisms, far = prisms.flatMap(p => p.poly).map(([x, z]) => x * Math.sin(f) + z * Math.cos(f));
  ok('both halves open to the same side', Math.max(...far) > 1.1 && Math.min(...far) > -.2);
}
{ // placing deployables on foot
  { // three furnaces fit in a triangle with a half wall on each side, as in the game (reported by the user)
    const cell = [{ type: 'foundation.triangle', pos: [0, .5, 0], rot: 0, grade: 'stone' }];
    for (let n = 0; n < 3; n++) cell.push({ ...candidates('wall.half', cell).find(c => c.pos[1] === .5), grade: 'stone' });
    const drop = (x, z, list) => { const eye = [0, 2.1, 0], d = [x, -1.5, z], n = Math.hypot(...d), r = deployAt('furnace', list, eye, d.map(v => v / n), 180, { part: cell[0], distance: n }); return { type: 'furnace', pos: r.pos, rot: r.rot }; };
    const full = [...cell];
    for (const deg of [60, 180, 300]) { const a = deg * Math.PI / 180, f = drop(Math.sin(a) * .9, Math.cos(a) * .9, full); ok(`furnace ${full.length - 3} fits in a small triangle room`, !blocker(f, full)); full.push(f); }
    ok('and all three are fine together', problems(full).length === 0 && full.length === 7);
    let room4 = false; for (let x = -1.4; x <= 1.4; x += .05) for (let z = -1.4; z <= 1.8; z += .05) if (Math.hypot(x, z) < .8 && !blocker({ type: 'furnace', pos: [x, .6, z], rot: 0 }, full)) room4 = true;
    ok('but not a fourth', !room4);
  }
  { // a sleeping bag: on the floor or the ground, whole, clear of walls held freely and flush with Shift
    const bag = (x, z, parts, { turns = 0, shift = false, yaw = 180 } = {}) => { const eye = [0, 2.1, .9], d = [x, -1.5, z - .9], n = Math.hypot(...d), all = [F, ...parts], r = deployAt('sleepingbag', parts.length ? all : [], eye, d.map(v => v / n), yaw, parts.length ? { part: F, distance: n } : undefined, turns, shift); return r && { type: 'sleepingbag', ...r }; }, wall = [P('wall', 0, .5, -1.5), P('wall', 1.5, .5, 0, 90)];
    let stuck = 0; for (let x = -.9; x <= 1.3; x += .1) for (let z = -1.3; z <= .4; z += .1) for (const turns of [0, 1]) { const b = bag(x, z, wall, { turns }); if (blocker(b, [F, ...wall])) stuck++; }
    ok('a sleeping bag held freely stays clear of walls', stuck === 0, stuck);
    ok('Shift puts it against a wall and into a corner', [0, 1].every(turns => { const b = bag(.6, -.6, wall, { turns, shift: true }); return !b.why && !blocker(b, [F, ...wall]); }));
    ok('it can lie on the ground, but not half over an edge', bag(0, -1, []).why === '' && bag(1.3, 0, [P('wall', 0, .5, -1.5)]).why === 'Too close to the edge');
  }
  { // a turret stands 0.41 m from a wall behind it, and keeps 0.6 m around itself clear of other deployables
    const by = (z, o) => !!blocker(P('autoturret', 0, .6, z), [F, o]);
    ok('a turret stops at a wall', by(-1.04, P('wall', 0, .5, -1.5)) && !by(-.98, P('wall', 0, .5, -1.5)));
    ok('and at another turret', by(.95, P('autoturret', 0, .6, 0)) && !by(1.05, P('autoturret', 0, .6, 0)));
  }
  { // the game lets a furnace as near as 0.45 m to a wall, and 0.95 m to the next one
    const by = (z, o) => !!blocker(P('furnace', 0, .6, z), [F, o]), wall = P('wall', 0, .5, -1.5);
    ok('a furnace stops at a wall', by(-1, wall) && !by(-.94, wall));
    ok('and at another furnace', by(.92, P('furnace', 0, .6, 0)) && !by(.96, P('furnace', 0, .6, 0)));
  }
  const aim = (type, x, z, parts = [F], eye = [0, 2.1, 1]) => { const d = [x - eye[0], (parts.length ? .6 : 0) - eye[1], z - eye[2]], n = Math.hypot(...d), dir = d.map(v => v / n); return deployAt(type, parts, eye, dir, 0, parts.length ? { part: F, distance: n } : undefined); };
  ok('a cupboard goes where you look', aim('cupboard', 0, -.3)?.why === '' && Math.abs(aim('cupboard', 0, -.3).pos[2] + .3) < .01 && Math.abs(aim('cupboard', 0, -.3).pos[1] - .6) < .01);
  ok('but not over the edge', aim('cupboard', 1.2, 0).why === 'Too close to the edge' && aim('box.small', 1.2, 0).why === '');
  ok('nor on the ground, where a box can go', aim('cupboard', 0, -1, []).why !== '' && aim('box.large', 0, -1, []).why === '');
  ok('a turret needs a building under all three legs', aim('autoturret', 0, 0).why === '' && aim('autoturret', 1.3, 0).why === 'Too close to the edge' && aim('autoturret', 0, -1, []).why === 'Needs a floor or foundation');
  ok('and not beyond 4 m', aim('box.large', 0, -4, []) === null);
}
for (const type of ['cupboard', 'box.large', 'box.small', 'furnace', 'autoturret', 'sleepingbag', 'workbench'].filter(t => PIECES[t])) {
  const on = P(type, 0, .6, 0), all = [F, on], gone = settle([on], all);
  ok(`${type} goes with the foundation under it`, gone.left.length === 0 && settle(all).fallen.length === 0);
  ok(`${type} on the ground stays`, settle([P(type, 9, 0, 9)], [F, P(type, 9, 0, 9)]).left.length === 1);
}
ok('without its foundation everything comes down', settle(roofed.slice(1)).left.length === 0);
{ const r = settle(roofed.filter(p => p !== W[0])); ok('with one wall gone only the overhang falls (4.4%, as read in the game)', r.fallen.length === 1 && r.fallen[0].pos[0] === 3); }
ok('with both walls gone the floors fall', names(settle(roofed.filter(p => !W.includes(p)))) === 'floor,floor');
{ const frame = P('wall.doorway', 0, .5, 1.5), box = { type: 'box.small', pos: [0, 3.6, 0], rot: 0 }, low = { type: 'box.small', pos: [5, 0, 5], rot: 0 };
  ok('doors and boxes go with what held them', names(settle([F, P('door', 0, .5, 1.5), box, low])) === 'door' && settle([F, frame, P('door', 0, .5, 1.5), P('floor', 0, 3.5, 0), box, low]).fallen.length === 0 && names(settle([frame, P('door', 0, .5, 1.5), P('floor', 0, 3.5, 0), box, low])) === 'box.small,door,floor,wall.doorway'); }
{ // no clip, and coming back from it inside something
  const solid = [F, P('wall', 0, .5, 1.5)], world = worldOf(solid), fly = (x, y, z) => ({ x, y, z, vy: 0, low: false, ground: false });
  b = fly(0, 1, 3); for (let n = 0; n < 120; n++) flyStep(b, { x: 0, y: 0, z: -3 }, 1 / 120); ok('no clip goes through a wall', Math.abs(b.z) < .01 && b.y === 1, b);
  flyStep(b, { x: 0, y: -50, z: 0 }, 1); ok('but not below the ground', b.y === 0, b);
  for (const [name, at] of [['in a wall', [0, 1, 1.5]], ['in a foundation', [.3, 0, .2]], ['high up', [0, 9, 0]]]) {
    b = fly(...at); for (let n = 0; n < 360; n++) walkStep(b, { x: 0, z: 0 }, world, 1 / 120);
    const z = b.z; for (let n = 0; n < 60; n++) walkStep(b, { x: 0, z: z > 1.5 ? 2 : -2 }, world, 1 / 120);
    ok(`after no clip ends ${name} you stand and can walk`, b.ground && Math.abs(b.z - z) > .5, b);
  }
}
{ // Shift+R: the whole build, and nothing of the one next to it
  const box = { type: 'box.small', pos: [0, .6, 0], rot: 0 }, frame = P('wall.doorway', 0, .5, 1.5), one = [F, P('foundation', 0, 2, 3), ...W.slice(1), frame, P('door', 0, .5, 1.5), P('floor', 0, 3.5, 0), P('floor', 3, 3.5, 0), box], two = [P('foundation', 12, .5, 0), P('wall', 12, .5, 1.5)], all = [...two, ...one];
  ok('everything attached is found from any piece of it', one.every(p => attached(p, all).length === one.length && !attached(p, all).some(q => two.includes(q))), null);
  ok('and the other build from its own', two.every(p => attached(p, all).length === 2), null);
  const big = []; for (let x = 0; x < 12; x++) for (let z = 0; z < 12; z++) big.push(P('foundation', x * 3, .5, z * 3), P('wall', x * 3, .5, z * 3 + 1.5), P('floor', x * 3, 3.5, z * 3));
  const t = performance.now(), n = attached(big[0], big).length; ok(`${n} pieces found in ${Math.round(performance.now() - t)} ms`, n === big.length, null);
}
{ // a wall shows its soft side to whoever builds it, whichever side of the foundation they are on; only the rotate key changes that
  const front = candidates('wall', [F, P('foundation', 0, .5, 3)], 0, true), at = (x, z) => front.find(c => c.pos[0] === x && c.pos[2] === z).ways, north = [0, 0, -1], south = [0, 0, 1];
  ok('looking one way, every wall faces the same way', [[0, -1.5], [0, 1.5], [0, 4.5]].every(([x, z]) => facing(at(x, z), north) === 180 && facing(at(x, z), south) === 0), null);
  ok('the rotate key flips it and flips it back', facing(at(0, 1.5), north, 1) === 0 && facing(at(0, 1.5), north, 2) === 180, null);
  const up = candidates('wall', [F, P('wall', 0, .5, 1.5, 180)], 0, true).find(c => c.pos[1] === 3.5 && c.pos[2] === 1.5);
  ok('a wall on a wall does not copy the one below', facing(up.ways, south) === 0 && facing(up.ways, north) === 180, null);
  ok('nothing extra is kept in the model', candidates('wall', [F]).every(c => Object.keys(c).sort().join() === 'pos,rot,type'), null);
}
// foundations go up one step from each other at most
{ const low = P('foundation', 0, 0, 0), high = P('foundation', 3, 1.5, 0), ys = list => [...new Set(['foundation', 'foundation.triangle'].flatMap(t => candidates(t, list)).map(c => c.pos[1]))].sort().join();
  ok('a foundation snaps level or one step up', ys([low]) === '0,1.5', null);
ok('and never two steps on flat land', ys([low, high]) === '0,1.5' && ys([P('foundation', 0, .5, 0), P('foundation', 3, 2, 0)]) === '0.5,2', null); }
console.log(bad ? `${bad} FAILED` : 'All walking checks pass.');
process.exitCode = bad ? 1 : 0;
