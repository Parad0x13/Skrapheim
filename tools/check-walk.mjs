// Checks the first person physics: node tools/check-walk.mjs
import { BODY, aimAt, flyStep, inTheWay, tooHigh, walkStep, worldOf, swungOpen } from '../public/walk.js';
import { PIECES, attached, blocker, candidates, deployAt, facing, problems, settle, stability } from '../public/model-snap.js';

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
b = walk([F, P('floor', 0, 3.5, 0)], [0, Y, 0], [0, 0], 1, { jump: true }); ok('jumping under a floor stays under it', b.top > Y + .5 && b.top + BODY.tall <= 3.41, b);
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
}
{ // placing deployables on foot
  const aim = (type, x, z, parts = [F], eye = [0, 2.1, 1]) => { const d = [x - eye[0], (parts.length ? .6 : 0) - eye[1], z - eye[2]], n = Math.hypot(...d), dir = d.map(v => v / n); return deployAt(type, parts, eye, dir, 0, parts.length ? { part: F, distance: n } : undefined); };
  ok('a cupboard goes where you look', aim('cupboard', 0, -.3)?.why === '' && Math.abs(aim('cupboard', 0, -.3).pos[2] + .3) < .01 && Math.abs(aim('cupboard', 0, -.3).pos[1] - .6) < .01);
  ok('but not over the edge', aim('cupboard', 1.2, 0).why === 'Too close to the edge' && aim('box.small', 1.2, 0).why === '');
  ok('nor on the ground, where a box can go', aim('cupboard', 0, -1, []).why !== '' && aim('box.large', 0, -1, []).why === '');
  ok('and not beyond 4 m', aim('box.large', 0, -4, []) === null);
}
for (const type of ['cupboard', 'box.large', 'box.small', 'furnace', 'sleepingbag', 'workbench'].filter(t => PIECES[t])) {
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
