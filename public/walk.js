// Walking physics for the first person view. Runs in Node too. Metres and seconds, y up, the ground at y = 0.
import { LEAF, OFFSET, PIECES, data, isHatch, plateOutline, roofJoins, turnBy, walkShapes } from './model-snap.js';

// radius and tall are the game's own player. eye (and the 75 degree view) are measured from two of the user's screenshots.
// jump rises 1.5 m, as the user reports: a floor on half walls is only just in reach. The rest is close by feel, not read from the game.
export const BODY = { radius: .5, tall: 1.8, low: 1.1, eye: 1.5, lowEye: .95, step: .38, walk: 2.8, run: 5.5, crouch: 1.7, climb: 2.5, fly: 18, flyFast: 36, jump: 8.5, gravity: 24 };

let game = null;
/** Walk against the game's own collision shapes (game-assets/walk.json, made by tools/extract_models.py) instead of the simple ones. null goes back. */
export const useShapes = shapes => { game = shapes; };
/** The game's shapes for a part as upright blocks and sloped triangles, or null when they were not read. */
function gameShapes(part, parts) {
  const piece = PIECES[part.type], name = `${part.type}${piece?.grades ? `.${part.grade ?? piece.grades[0]}` : ''}`;
  if (!game?.[name]) return null;
  const { p, q } = OFFSET(part.type), a = part.rot * Math.PI / 180, s = Math.sin(a), c = Math.cos(a), prisms = [], tris = [];
  const add = (model, swing = 0) => {
    const t = swing * LEAF.open * Math.PI / 180, hinge = swing * LEAF.wide, ts = Math.sin(t), tc = Math.cos(t);
    const at = v => {
      let [x, y, z] = turnBy(q, v).map((n, i) => n + p[i]);
      if (swing) { x -= hinge; [x, z] = [x * tc + z * ts + hinge, z * tc - x * ts]; }
      return [part.pos[0] + x * c + z * s, part.pos[1] + y, part.pos[2] - x * s + z * c];
    };
    for (const [poly, lo, hi] of game[model]?.blocks ?? []) prisms.push({ poly: poly.map(([x, z]) => { const w = at([x, 0, z]); return [w[0], w[2]]; }), lo: at([0, lo, 0])[1], hi: at([0, hi, 0])[1] });
    for (const t of game[model]?.slopes ?? []) tris.push(t.map(at));
  };
  if (isHatch(part)) { add(name); if (!part.moving) add(`${name}.${part.rolled ? 'open' : 'shut'}`); return { prisms, tris }; }
  if (part.rolled) { add(`${name}.open`); return { prisms, tris }; }
  add(name);
  if (part.type === 'door.double') { add(`${name}.left`, part.swung ? -1 : 0); add(`${name}.right`, part.swung ? 1 : 0); }
  if (piece.kind === 'roof') for (const j of roofJoins(part, parts)) add(`${name}.${j}`);
  return { prisms, tris };
}
/** Where someone can climb at an open hatch: an upright block from the game, and the direction the ladder is in from there. */
function ladderOf(part) {
  const { c: [x, y, z], e: [w, h, d] } = data.pieces[part.type].ladder[part.grade ?? 'metal'], { p, q } = OFFSET(part.type), a = part.rot * Math.PI / 180, s = Math.sin(a), c = Math.cos(a);
  const turn = v => { const [i, , k] = turnBy(q, v); return [i * c + k * s, k * c - i * s]; }, home = [part.pos[0] + p[0] * c + p[2] * s, part.pos[2] - p[0] * s + p[2] * c];
  return { poly: [[-w, -d], [w, -d], [w, d], [-w, d]].map(([i, k]) => turn([x + i, 0, z + k]).map((v, n) => v + home[n])), lo: part.pos[1] + y - h, hi: part.pos[1] + y + h, to: turn([1, 0, 0]) };
}
/** Everything solid in a list of parts, and the ladders of open hatches. */
export function worldOf(parts) {
  const prisms = [], tris = [], ladders = parts.filter(p => p.rolled && isHatch(p)).map(ladderOf);
  for (const p of parts) { const w = gameShapes(p, parts) ?? (p.rolled && !isHatch(p) ? { prisms: [], tris: [] } : walkShapes(p, parts)); prisms.push(...w.prisms); tris.push(...w.tris); }
  for (const p of prisms) p.box = [0, 1].flatMap(k => { const v = p.poly.map(q => q[k]); return [Math.min(...v), Math.max(...v)]; });
  for (const t of tris) t.box = [0, 2].flatMap(k => [Math.min(t[0][k], t[1][k], t[2][k]), Math.max(t[0][k], t[1][k], t[2][k])]);
  return { prisms, tris, ladders };
}
/** How hinged doors open, from the game's own animation: how far in degrees, around a hinge [along the door, out of it]. They always swing the same way (opensAwayFromPlayer is off). */
export const DOOR = { open: 94.9, hinge: [-.598, .016] };
// How far it has turned every 25 ms, read from the same animation. It overshoots, and opens after a moment for the latch.
const SWING = {
  open: [0, 0, 0, 0, 0, 0, 0, .8, 2.9, 6.4, 11.1, 17, 23.7, 30.9, 38.5, 46, 53.1, 58.9, 63.8, 68.1, 72, 75.9, 79.7, 83.4, 86.8, 90.1, 93.2, 94.9, 93.3, 92.2, 91.4, 90.7, 90.2, 89.9, 89.7, 89.7, 89.8, 89.9, 90.1, 90.5, 90.9, 91.3, 91.8, 92.3, 92.7, 93.2, 93.7, 94.1, 94.5, 94.8, 94.9],
  close: [94.9, 93.7, 91.8, 89, 85.8, 82.2, 78.2, 74, 69.5, 64.9, 60.1, 55.2, 50.3, 45.3, 40.2, 35, 29.7, 24.3, 18.8, 13.1, 7.2, .7, -.3, .4, .7, .6, .3, 0],
};
// The same for the two halves of a double door, which start at once and are slightly out of step.
const DOUBLE = {
  open: [[0, 5.2, 10.2, 15, 19.5, 23.9, 28, 32, 35.8, 39.5, 43, 46.3, 49.5, 52.6, 55.6, 58.4, 61.1, 63.7, 66.2, 68.6, 70.9, 73.1, 75.2, 77.3, 79.2, 81.1, 83, 84.8, 86.5, 88.2, 89.8, 91.4, 93, 94.5, 96, 97.5, 99, 99.8, 99.4, 98.3, 97.1, 96.1, 95.5, 95.3, 95.5, 96, 96.7, 97.6, 98.6, 99.4, 100],
    [0, 4.8, 9.4, 14, 18.4, 22.7, 26.8, 30.8, 34.6, 38.1, 41.5, 44.6, 47.5, 50.2, 52.8, 55.2, 57.4, 59.5, 61.6, 63.5, 65.3, 67, 68.7, 70.4, 72, 73.6, 75.3, 76.8, 78.4, 80, 81.6, 83.1, 84.7, 86.3, 87.9, 89.5, 91.1, 92.7, 94.3, 96, 97.7, 99.3, 99.2, 97.6, 95.9, 94.8, 94.7, 96, 97.6, 99.2, 100]],
  close: [[100, 96.6, 93.1, 89.8, 86.7, 83.5, 80.3, 77.1, 73.8, 70.3, 66.6, 62.6, 58.1, 53.2, 47.7, 41.6, 34.7, 27.1, 18.7, 9.7, 0, 0.8, 1.6, 2.2, 2, 1.3, 0.5, 0],
    [100, 96.7, 93.4, 90.2, 87.1, 83.9, 80.6, 77.1, 73.5, 69.7, 65.5, 61.1, 56.3, 51.2, 45.6, 39.6, 33, 25.9, 18.1, 9.5, 0, 1.9, 2.7, 4.4, 3.5, 2.3, 1.2, 0]],
};
/** The angle of a door that began to open or close `time` seconds ago, and whether it is done. A double door's right half is `other`. */
export function swingAt(open, time, double = false) {
  const way = open ? 'open' : 'close', list = double ? DOUBLE[way][0] : SWING[way], two = DOUBLE[way][1], at = Math.min(time / .025, list.length - 1), i = Math.floor(at), next = list[i + 1] ?? list[i];
  return { angle: list[i] + (next - list[i]) * (at - i), ...(double && { other: two[i] + ((two[i + 1] ?? two[i]) - two[i]) * (at - i) }), done: at === list.length - 1 };
}
/**
 * How the parts of a hatch's lid lie `time` seconds after it began to open or close: { parts: [{ name, p, q }], done }, each a move from where it lies shut,
 * in the game's own animation (30 pictures a second, smoothed between them). Null when the game's models were not read.
 */
export function hatchAt(part, open, time) {
  const { parts, moves } = game?.[`${part.type}.${part.grade}`] ?? {}, list = moves?.[open ? 'open' : 'close'];
  if (!list) return null;
  const at = Math.min(time * 30, list.length - 1), i = Math.floor(at), f = at - i;
  return { done: at === list.length - 1, parts: parts.map((name, n) => { const a = list[i][n], b = (list[i + 1] ?? list[i])[n], v = a.map((x, k) => x + (b[k] - x) * f), size = Math.hypot(...v.slice(3)); return { name, p: v.slice(0, 3), q: v.slice(3).map(x => x / size) }; }) };
}
/** A hatch while its lid moves: only its border is solid. */
export const bare = hatch => ({ ...hatch, moving: true });
/** An open door as a part of its own, turned around its hinge. Of a garage door only the roller is left. */
export function swungOpen(door) {
  if (door.type === 'door.garage' || isHatch(door)) return { ...door, rolled: true };
  if (door.type === 'door.double') return { ...door, swung: true };
  const [x, z] = DOOR.hinge, at = r => { const s = Math.sin(r * Math.PI / 180), c = Math.cos(r * Math.PI / 180); return [x * c + z * s, z * c - x * s]; }, rot = door.rot - DOOR.open, [a, b] = at(door.rot), [c, d] = at(rot);
  return { ...door, pos: [door.pos[0] + a - c, door.pos[1], door.pos[2] + b - d], rot };
}
/** How far a circle at x, z has to move to leave a convex outline, or null when it does not touch. */
function pushOut(poly, x, z, r) {
  let best = Infinity, bx = 0, bz = 0, sign = 0, inside = true;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i], [cx, cz] = poly[(i + 1) % poly.length], dx = cx - ax, dz = cz - az, len = dx * dx + dz * dz || 1e-9;
    const side = Math.sign(dx * (z - az) - dz * (x - ax));
    if (side) { if (!sign) sign = side; else if (side !== sign) inside = false; }
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len)), ex = x - ax - dx * t, ez = z - az - dz * t, d = Math.hypot(ex, ez);
    if (d < best) { best = d; bx = ex; bz = ez; }
  }
  if (!inside && best >= r) return null;
  const far = inside ? -(best + r) : r - best, d = best || 1e-9;
  return [bx / d * far, bz / d * far];
}
/** Height of a sloped surface above x, z, or null beside it. */
function heightAt([a, b, c], x, z) {
  const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(d) < 1e-6) return null;
  const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d, w = 1 - u - v;
  return u < -1e-4 || v < -1e-4 || w < -1e-4 ? null : u * a[1] + v * b[1] + w * c[1];
}
/** The spot of a triangle, seen from above, that is nearest to x, z. */
function nearest(t, x, z) {
  if (heightAt(t, x, z) !== null) return [x, z];
  let best = Infinity, at = null;
  for (let i = 0; i < 3; i++) {
    const [ax, , az] = t[i], [bx, , bz] = t[(i + 1) % 3], dx = bx - ax, dz = bz - az, k = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1e-9)));
    const p = [ax + dx * k, az + dz * k], d = Math.hypot(p[0] - x, p[1] - z);
    if (d < best) { best = d; at = p; }
  }
  return at;
}
// The body's round underside rests on an edge up to FEET from its middle (a 50 degree slope). There it hangs dip() lower than on flat ground.
const FEET = .38, dip = d => BODY.radius - Math.sqrt(BODY.radius ** 2 - d * d);
const STAIR = .47; // on stairs the body touches the edge of the next step this far ahead
/** The height at which the body rests on a sloped surface, or null when that is out of reach. On stairs the edges carry it, so it glides up them as on a ramp. */
function restOn(t, x, z) {
  const [x0, x1, z0, z1] = t.box;
  if (x < x0 - STAIR || x > x1 + STAIR || z < z0 - STAIR || z > z1 + STAIR) return null;
  const [a, b, c] = t, ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) * (ny < 0 ? -1 : 1) || 1e-9;
  nx /= len; ny /= len; nz /= len;
  if (ny < .3) return null; // as good as upright
  let best = null;
  for (const p of [[x, z], [x - nx * BODY.radius, z - nz * BODY.radius]]) { // below the middle, and where a ball touches this slope
    const [px, pz] = nearest(t, ...p), d = Math.hypot(px - x, pz - z);
    if (d > STAIR) continue;
    const y = a[1] - (nx * (px - a[0]) + nz * (pz - a[2])) / ny - dip(d);
    if (best === null || y > best) best = y;
  }
  return best;
}
/** The same for something with a flat top. */
function restAt(p, x, z) {
  const out = pushOut(p.poly, x, z, FEET);
  if (!out) return null;
  return p.hi - dip(Math.max(0, FEET - Math.hypot(...out)));
}
const touches = (p, x, z, r) => pushOut(p.poly, x, z, r) !== null;
/** Whether a new part would go through the body. */
export function inTheWay(part, body) {
  const { prisms, tris } = worldOf([part]), lo = body.y + BODY.step, hi = body.y + (body.low ? BODY.low : BODY.tall) - .01;
  return prisms.some(p => p.lo < hi && p.hi > lo && touches(p, body.x, body.z, BODY.radius - .02))
    || tris.some(t => { const y = heightAt(t, body.x, body.z); return y !== null && y > lo && y < hi; });
}

// ---------- the building plan ----------
// A new foundation floats this far along the line of sight and turns with you (measured from the user's screenshot).
export const FAR = 4;
// How low and high a new foundation may be: lowest measured from a screenshot (its top 10 cm above the sand), highest from the game's ground checks.
const LOW = 0, HIGH = 2.6;
const NEAR = .45; // how far off the dot a snap point may be, in radians
/** The outline of a spot: a wall's face, or the square or triangle that anything flat covers. */
function outline(piece, { pos: [x, y, z], rot }) {
  const a = rot * Math.PI / 180, at = (r, f, up = 0) => [x + r * Math.cos(a) + f * Math.sin(a), y + up, z - r * Math.sin(a) + f * Math.cos(a)];
  if (piece.height) return [at(-1.5, 0), at(1.5, 0), at(1.5, 0, piece.height), at(-1.5, 0, piece.height)];
  if (piece.sides === 3) return plateOutline({ type: piece.base ? 'foundation.triangle' : 'floor.triangle', pos: [x, y, z], rot }).map(p => [p[0], y, p.at(-1)]);
  if (piece.peak) return [at(-1.5, -Math.sqrt(3) / 2), at(1.5, -Math.sqrt(3) / 2), at(0, Math.sqrt(3))];
  return [at(-1.5, -1.5), at(1.5, -1.5), at(1.5, 1.5), at(-1.5, 1.5)];
}
const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const times = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** How far along the line of sight it passes through an outline, or Infinity. */
function through(poly, eye, dir) {
  const n = times(sub(poly[1], poly[0]), sub(poly[2], poly[0])), slant = dot(n, dir), d = dot(n, sub(poly[0], eye)) / slant;
  if (Math.abs(slant) < 1e-9 || d <= 0) return Infinity;
  const p = eye.map((v, i) => v + dir[i] * d), sides = poly.map((c, i) => dot(n, times(sub(poly[(i + 1) % poly.length], c), sub(p, c))));
  return sides.every(s => s >= 0) || sides.every(s => s <= 0) ? d : Infinity;
}
/**
 * Where the piece in hand would go: the spot closest to the dot in the middle of the view. A wall counts by the edge it stands on.
 * spots: from candidates(); rare: true makes one less likely. eye and dir: [x, y, z], dir of length 1. yaw: radians. hit: distance to what is looked at.
 * Returns { pos, rot, loose? } or null.
 */
export function aimAt(piece, spots, eye, dir, yaw, hit = Infinity) {
  const reach = Math.min(FAR + 1.5, hit + .6);
  let best = null, least = Infinity;
  for (const s of spots) {
    const poly = outline(piece, s), edges = piece.height ? [[poly[0], poly[1]]] : poly.map((p, i) => [p, poly[(i + 1) % poly.length]]), d = through(poly, eye, dir);
    let off = d > reach ? Infinity : piece.height ? .3 : 0; // looking through a wall's empty place also points at it, but less than its edge does
    if (off) for (const [a, b] of edges) for (let t = 0; t <= 1; t += .05) {
      const to = a.map((v, i) => v + (b[i] - v) * t - eye[i]), far = Math.hypot(...to);
      if (far > .01 && far <= reach) off = Math.min(off, Math.acos(Math.max(-1, Math.min(1, dot(to, dir) / far))));
    }
    const score = off + Math.min(d, reach) * .01 + (s.rare ? .25 : 0);
    if (off < NEAR && score < least) { least = score; best = s; }
  }
  if (best) return best;
  if (!piece.base) return null;
  const turn = ((yaw * 180 / Math.PI) % 360 + 360) % 360, pos = eye.map((v, i) => Math.round((v + dir[i] * FAR) * 1000) / 1000);
  pos[1] = Math.max(LOW, pos[1]); // aiming into the ground leaves it as low as it can stand
  return { pos, rot: Math.round(turn * 100) / 100, loose: true };
}
/** Whether a new foundation's legs would not reach the ground. */
export const tooHigh = ({ pos }) => pos[1] > HIGH;

/** No clip: moves a body straight through everything, only not below the ground. want: speeds { x, y, z }. */
export function flyStep(body, want, dt) {
  body.x += want.x * dt;
  body.y = Math.max(0, body.y + want.y * dt);
  body.z += want.z * dt;
  return Object.assign(body, { vy: 0, low: false, ground: false });
}
/**
 * Moves a body { x, y, z, vy, low, ground } by dt. want: { x, z } speed to go at, jump, low, climb: speed up or down a ladder.
 * Ladders: where one reaches is the game's, the rest is ours. From the ground you get on by walking towards it, in the air it catches you, and a jump lets go.
 */
export function walkStep(body, want, all, dt) {
  const within = ({ box: [x0, x1, z0, z1] }) => body.x > x0 - 1.2 && body.x < x1 + 1.2 && body.z > z0 - 1.2 && body.z < z1 + 1.2;
  const world = { prisms: all.prisms.filter(within), tris: all.tris.filter(within) };
  const b = BODY, step = body.ground ? b.step : .18; // in the air, an edge FEET away is .18 m above the lowest point
  const headroom = h => !world.prisms.some(p => p.lo < body.y + h - .01 && p.hi > body.y + step && touches(p, body.x, body.z, b.radius - .02))
    && !world.tris.some(t => { const y = heightAt(t, body.x, body.z); return y !== null && y > body.y + step && y < body.y + h; });
  if (want.low) body.low = true;
  else if (body.low && headroom(b.tall)) body.low = false;
  const tall = body.low ? b.low : b.tall;
  body.off = Math.max(0, (body.off ?? 0) - dt);
  const ladder = !body.off && all.ladders?.find(l => l.hi > body.y && l.lo < body.y + tall && touches(l, body.x, body.z, b.radius));
  const on = ladder && (!body.ground || (want.climb > 0 && want.x * ladder.to[0] + want.z * ladder.to[1] > .5 * Math.hypot(want.x, want.z)));
  if (on && want.jump) { body.off = .5; body.vy = 0; body.ground = false; return body; }
  if (want.jump && body.ground) { body.vy = b.jump; body.ground = false; }

  // sideways: slopes stop a move outright, flat-sided things push the body out so it slides along them
  const free = (x, z) => !world.tris.some(t => { const y = heightAt(t, x, z); return y !== null && y > body.y + step && y < body.y + tall; });
  const was = [body.x, body.z];
  if (free(body.x + want.x * dt, body.z)) body.x += want.x * dt;
  if (free(body.x, body.z + want.z * dt)) body.z += want.z * dt;
  for (let n = 0; n < 4; n++) {
    let moved = false;
    for (const p of world.prisms) {
      if (p.lo >= body.y + tall - .01 || p.hi <= body.y + step) continue;
      // the game's body is a capsule: round at both ends, so it is narrower where only an end reaches
      const past = Math.max(0, body.y + b.radius - p.hi, p.lo - (body.y + tall - b.radius));
      const out = pushOut(p.poly, body.x, body.z, Math.sqrt(Math.max(0, b.radius ** 2 - past ** 2)));
      if (out && Math.hypot(...out) > 1e-6) { body.x += out[0]; body.z += out[1]; moved = true; }
    }
    if (!moved) break;
    if (n === 3) [body.x, body.z] = was; // squeezed between things that do not leave room
  }

  // up and down
  let floor = 0;
  for (const p of world.prisms) if (p.hi > floor && p.hi <= body.y + step) { const y = restAt(p, body.x, body.z); if (y > floor) floor = y; }
  for (const t of world.tris) { const y = restOn(t, body.x, body.z); if (y !== null && y > floor && y <= body.y + step) floor = y; }
  if (on) {
    let y = body.y + (want.climb ?? 0) * dt;
    if (y > body.y) for (const p of world.prisms) if (p.lo >= body.y + tall - .02 && y + tall > p.lo && touches(p, body.x, body.z, FEET)) y = Math.max(body.y, p.lo - tall);
    return Object.assign(body, { y: Math.max(floor, y), vy: 0, ground: y <= floor });
  }
  if (body.ground && body.vy <= 0 && body.y - floor <= step) { body.y = floor; body.vy = 0; return body; } // follows steps and slopes down
  let y = body.y + (body.vy - b.gravity * dt / 2) * dt; // exact, so a jump is as high at any frame rate
  body.vy -= b.gravity * dt;
  if (body.vy > 0) {
    let roof = Infinity;
    for (const p of world.prisms) if (p.lo >= body.y + tall - .02 && p.lo < roof && touches(p, body.x, body.z, FEET)) roof = p.lo;
    for (const t of world.tris) { const h = heightAt(t, body.x, body.z); if (h !== null && h >= body.y + tall - .02 && h < roof) roof = h; }
    if (y + tall > roof) { y = Math.max(body.y, roof - tall); body.vy = 0; }
  }
  body.ground = body.vy <= 0 && y <= floor;
  body.y = body.ground ? floor : y;
  if (body.ground) body.vy = 0;
  return body;
}
