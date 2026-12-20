// Building rules: how pieces snap, what blocks them, how stable they are and what they cost.
// Sizes, snap points, support values and costs come from the game (building-data.js). No rendering, so it runs in Node.
//
// Units are metres, y is up. A part is { type, pos: [x,y,z], rot, grade?, size?, color? }.
// rot is degrees around y (shapes may use [x,y,z]). pos is the bottom centre, except for foundations and floors,
// where it is the middle of the 0.2 m slab that walls stand in. A wall at rot 0 has its hard side facing +z.
import data from './building-data.js';

export { data };
export const GRADES = {
  twig: { name: 'Twig', color: '#b59a62' }, wood: { name: 'Wood', color: '#8d5f39' }, stone: { name: 'Stone', color: '#94928a' },
  metal: { name: 'Sheet metal', color: '#7d6558' }, armored: { name: 'Armored', color: '#4d5a63' },
};
const ALL = Object.keys(GRADES), DOORS = ['wood', 'metal', 'armored'];
export const PIECES = {
  foundation: { name: 'Foundation', kind: 'plate', sides: 4, base: true, grades: ALL },
  'foundation.triangle': { name: 'Triangle foundation', kind: 'plate', sides: 3, base: true, grades: ALL },
  wall: { name: 'Wall', kind: 'wall', height: 3, grades: ALL },
  'wall.doorway': { name: 'Doorway', kind: 'wall', height: 3, grades: ALL },
  'wall.window': { name: 'Window', kind: 'wall', height: 3, grades: ALL },
  'wall.frame': { name: 'Wall frame', kind: 'wall', height: 3, grades: ALL },
  'wall.half': { name: 'Half wall', kind: 'wall', height: 1.5, grades: ALL },
  'wall.low': { name: 'Low wall', kind: 'wall', height: 1, grades: ALL },
  floor: { name: 'Floor', kind: 'plate', sides: 4, grades: ALL },
  'floor.triangle': { name: 'Triangle floor', kind: 'plate', sides: 3, grades: ALL },
  'floor.frame': { name: 'Floor frame', kind: 'plate', sides: 4, grades: ALL },
  'floor.triangle.frame': { name: 'Triangle floor frame', kind: 'plate', sides: 3, grades: ALL },
  roof: { name: 'Roof', kind: 'roof', grades: ALL },
  'roof.triangle': { name: 'Triangle roof', kind: 'roof', peak: true, grades: ALL },
  'stairs.l': { name: 'L-shaped stairs', kind: 'stairs', grades: ALL },
  'stairs.u': { name: 'U-shaped stairs', kind: 'stairs', grades: ALL },
  door: { name: 'Door', kind: 'door', host: 'wall.doorway', height: 2.2, grades: DOORS },
  'door.garage': { name: 'Garage door', kind: 'door', host: 'wall.frame', height: 2.85, grades: ['metal'] },
  'door.double': { name: 'Double door', kind: 'door', host: 'wall.frame', height: 2.85, grades: DOORS },
  bars: { name: 'Window bars', kind: 'door', host: 'wall.window', height: 2.2, grades: DOORS }, // hangs in its window as a door does in its doorway, but never opens
  'embrasure.h': { name: 'Horizontal embrasure', kind: 'door', host: 'wall.window', height: 2.6, grades: ['metal'] }, // fits over a window from one side, also one with bars
  'embrasure.v': { name: 'Vertical embrasure', kind: 'door', host: 'wall.window', height: 2.6, grades: ['metal'] },
  hatch: { name: 'Ladder hatch', kind: 'door', host: 'floor.frame', sides: 4, grades: ['metal', 'armored'] }, // lies in a floor frame; its lid opens into a ladder that hangs down
  'hatch.triangle': { name: 'Triangle ladder hatch', kind: 'door', host: 'floor.triangle.frame', sides: 3, grades: ['metal', 'armored'] },
  cupboard: { name: 'Tool cupboard', kind: 'item', icon: 'cupboard.tool' },
  'box.large': { name: 'Large box', kind: 'item', icon: 'box.wooden.large' },
  'box.small': { name: 'Small box', kind: 'item', icon: 'box.wooden' },
  sleepingbag: { name: 'Sleeping bag', kind: 'item', icon: 'sleepingbag' },
  furnace: { name: 'Furnace', kind: 'item', icon: 'furnace' },
  autoturret: { name: 'Auto turret', kind: 'item', icon: 'autoturret' },
  guntrap: { name: 'Shotgun trap', kind: 'item', icon: 'guntrap' },
  workbench: { name: 'Workbench', kind: 'item', icon: 'workbench1' },
  box: { name: 'Box', kind: 'shape' }, cylinder: { name: 'Cylinder', kind: 'shape' }, sphere: { name: 'Sphere', kind: 'shape' },
  cone: { name: 'Cone', kind: 'shape' }, wedge: { name: 'Wedge', kind: 'shape' },
};
export const SIDE = 3, STOREY = 3, FOUNDATION_TOP = 0.5, SLAB = 0.1, COLLAPSE = 0.05;
const FOUNDATION_DEPTH = 3; // the game's foundation reaches 3 m down, so a raised one still touches the ground

const rad = d => d * Math.PI / 180;
const round = n => Math.round(n * 1e4) / 1e4 + 0;
const degrees = r => ((round(r) % 360) + 360) % 360;
const yaw = p => Array.isArray(p.rot) ? p.rot[1] : p.rot || 0;
const kind = p => PIECES[p.type]?.kind;
const same = (a, b, gap = .05) => Math.abs(a[0] - b[0]) < gap && Math.abs(a[1] - b[1]) < gap && Math.abs(a[2] - b[2]) < gap;

// ---------- small rigid transforms: { p: position, q: quaternion } ----------
const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const conj = q => [-q[0], -q[1], -q[2], q[3]];
export const turnBy = (q, v) => qmul(qmul(q, [...v, 0]), conj(q)).slice(0, 3);
const qy = d => [0, Math.sin(rad(d) / 2), 0, Math.cos(rad(d) / 2)];
const qz = d => [0, 0, Math.sin(rad(d) / 2), Math.cos(rad(d) / 2)];
const mul = (a, b) => { const v = turnBy(a.q, b.p); return { p: [a.p[0] + v[0], a.p[1] + v[1], a.p[2] + v[2]], q: qmul(a.q, b.q) }; };
const inverse = a => { const q = conj(a.q); return { p: turnBy(q, a.p).map(x => -x), q }; };

// Where the game's origin for a piece sits in ours: its walls run along z, and its triangles pivot on an edge.
const HOME = { p: [0, 0, 0], q: [0, 0, 0, 1] }, ALONG = { p: [0, 0, 0], q: qy(-90) };
const SILL = { p: [0, 1, 0], q: ALONG.q }; // bars and embrasures have their origin at the window's sill; ours is the foot of its wall, like the window itself
// This turn puts the game's hard side at our +z; tools/check-rules.mjs checks it against the data.
// A hatch's ladder hangs at our +z. The triangle one does not turn around its frame's middle, but .15 m beside it.
const HATCH = { 4: ALONG, 3: { p: [0, 0, .15], q: ALONG.q } };
export const OFFSET = t => t.startsWith('hatch') ? HATCH[PIECES[t].sides] : PIECES[t].host === 'wall.window' ? SILL : ['wall', 'door'].includes(PIECES[t].kind) ? ALONG : PIECES[t].sides === 3 ? { p: [0, 0, SIDE / (2 * Math.sqrt(3))], q: HOME.q } : HOME;
const toWorld = p => mul({ p: p.pos, q: qy(yaw(p)) }, OFFSET(p.type));
const socketsOf = t => data.pieces[t]?.sockets ?? [];
const forward = t => turnBy(t.q, [0, 0, 1]);

// ---------- outlines ----------
const outline = (pos, rot, sides, reach) => Array.from({ length: sides }, (_, i) => {
  const a = rad(rot + (i + .5) * 360 / sides);
  return [pos[0] + Math.sin(a) * reach, pos[2] + Math.cos(a) * reach];
});
export const plateOutline = p => { const n = PIECES[p.type].sides; return outline(p.pos, yaw(p), n, n === 4 ? SIDE / Math.SQRT2 : SIDE / Math.sqrt(3)); };
/** Separating axis test for convex outlines: true when they share area. Touching does not count. */
function cross(a, b, gap) {
  for (const poly of [a, b]) for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i], [x1, z1] = poly[(i + 1) % poly.length], len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 1e-6) continue;
    const nx = (z1 - z0) / len, nz = (x0 - x1) / len;
    const da = a.map(c => c[0] * nx + c[1] * nz), db = b.map(c => c[0] * nx + c[1] * nz);
    if (Math.max(...da) <= Math.min(...db) + gap || Math.max(...db) <= Math.min(...da) + gap) return false;
  }
  return true;
}
export const overlaps = (a, b) => cross(plateOutline(a), plateOutline(b), .02);
/**
 * A foundation that stands too close to this one, or undefined. The game marks the middle of every edge (BuildingProximity) and
 * refuses foundations whose marks come nearer than this without the edges joining, so a 30 degree gap is too small and 60 is fine.
 * The marks are read from the game; the distance fits that and a screenshot of a refused placement.
 */
const APART = 1.49;
const middles = p => { const o = plateOutline(p); return o.map(([x, z], i) => { const [u, v] = o[(i + 1) % o.length]; return [(x + u) / 2, (z + v) / 2]; }); };
/** Whether two foundations meet along an edge, at any height. */
const besides = (a, b) => middles(a).some(m => middles(b).some(n => Math.hypot(m[0] - n[0], m[1] - n[1]) < .05));
export function crowds(part, parts) {
  const mine = middles(part);
  return parts.find(o => {
    if (o === part || !PIECES[o.type]?.base || Math.hypot(o.pos[0] - part.pos[0], o.pos[2] - part.pos[2]) > 5 || Math.abs(o.pos[1] - part.pos[1]) >= FOUNDATION_DEPTH) return false;
    const gap = Math.min(...mine.flatMap(a => middles(o).map(b => Math.hypot(a[0] - b[0], a[1] - b[1]))));
    return overlaps(part, o) || (gap > .05 && gap < APART);
  });
}

/** Whether a wall stands where a side of this raised foundation goes down to the ground: the two cannot share that space (the user, from the game). */
const walledIn = (base, wall) => wall.pos[1] < base.pos[1] - .05 && wall.pos[1] + PIECES[wall.type].height > base.pos[1] - FOUNDATION_DEPTH + .05
  && middles(base).some(([x, z]) => Math.hypot(x - wall.pos[0], z - wall.pos[2]) < .05);

// ---------- what each piece is made of: [shape, size, bottom-centre position, colour?, x tilt in radians?] ----------
const opening = (w, sill, head, h = 3) => [
  ['box', [(3 - w) / 2, h, .2], [-(3 + w) / 4, 0, 0]], ['box', [(3 - w) / 2, h, .2], [(3 + w) / 4, 0, 0]],
  ...(sill ? [['box', [w, sill, .2], [0, 0, 0]]] : []), ['box', [w, h - head, .2], [0, head, 0]],
];
// A triangle roof stands on its 3 m edge at -z and rises 3 m to a point at +z. Its origin is the middle of the triangle.
const EAVE = SIDE / (2 * Math.sqrt(3)), PEAK = SIDE / Math.sqrt(3), RUN = EAVE + PEAK;
/** A double door's halves: the hinges are this far from the middle, and both swing to the same side. Read from the game. */
export const LEAF = { wide: 1.2, thick: .1, open: 100 };
const WOOD = '#8a5c34', DARK = '#6d4726', STEEL = '#5c5f60';
export const RIM = .15;
const SHAPES = {
  floor: [['box', [3, .2, 3], [0, -SLAB, 0]]],
  'floor.triangle': [['tri', [1, .2, 1], [0, -SLAB, 0]]],
  'floor.triangle.frame': [['rim', [1, .2, 1], [0, -SLAB, 0]]], // only a border, RIM wide
  hatch: [...[[0, 1.05, 2.7, .6], [0, -1.05, 2.7, .6], [1.05, 0, .6, 1.5], [-1.05, 0, .6, 1.5]].map(([x, z, w, d]) => ['box', [w, .2, d], [x, -SLAB, z]]), ['box', [1.5, .3, 1.5], [0, -.15, 0], '#59636a']], // the last is the lid
  'hatch.triangle': [['rim', [1, .2, 1], [0, -SLAB, 0]], ['box', [1.5, .3, 1.5], [0, -.15, .1], '#59636a']],
  'floor.frame': [[0, 1.425, 2.7], [0, -1.425, 2.7], [1.425, 0, .15], [-1.425, 0, .15]].map(([x, z, w]) => ['box', [w, .2, x ? 3 : .15], [x, -SLAB, z]]),
  wall: [['box', [3, 3, .2], [0, 0, 0]]],
  'wall.half': [['box', [3, 1.5, .2], [0, 0, 0]]],
  'wall.low': [['box', [3, 1, .2], [0, 0, 0]]],
  'wall.doorway': opening(1.2, 0, 2.2),
  'wall.window': opening(2.2, 1, 2.2),
  'wall.frame': opening(2.7, 0, 2.85),
  roof: [['box', [3, .15, Math.hypot(3, 3)], [0, 1.425, 0], null, -Math.PI / 4]],
  'roof.triangle': [['tri', [1, .15, Math.hypot(RUN, STOREY) / RUN], [0, .925, 0], null, Math.PI - Math.atan(STOREY / RUN)]], // the plain triangle points to -z, so it is tipped over
  door: [['box', [1.2, 2.2, .125], [0, 0, 0]], ['box', [.08, .16, .22], [.45, 1, 0], '#2c2c2a']],
  'door.garage': Array.from({ length: 5 }, (_, i) => ['box', [2.7, .57, .1], [0, i * .57, 0]]),
  'door.double': [...[-1, 1].flatMap(s => [['box', [LEAF.wide, 2.7, LEAF.thick], [s * LEAF.wide / 2, 0, 0]], ['box', [.15, 2.85, .12], [s * 1.275, 0, 0]]]), ['box', [2.4, .15, .12], [0, 2.7, 0]]],
  ...Object.fromEntries(Object.entries({ // the game's own collision boxes: wide, high, deep, then across (the other way round), bottom, out
    'embrasure.h': [[.375, 1.153, .05, 1.29, 1.033, .17], [2.935, .831, .05, .092, 1.785, .17], [1.019, .82, .027, .961, .582, .182], [1.34, .481, .023, -.045, .913, .222], [.818, .948, .026, -.996, .455, .182], [.435, .596, .05, -1.275, 1.276, .17]],
    'embrasure.v': [[.921, 1.372, .026, 1.019, .949, .171], [1.364, .388, .038, .042, 2.224, .15], [1.419, .316, .027, .636, .73, .171], [1.336, .378, .027, -.731, .688, .171], [.519, 1.325, .03, -.001, 1.091, .25], [.516, .19, .1, .006, .913, .238], [.875, 1.452, .017, -.987, .924, .167]],
  }).map(([type, boxes]) => [type, boxes.map(([w, h, d, x, y, z]) => ['box', [w, h, d], [-x, y, z]])])),
  bars: [...Array.from({ length: 8 }, (_, i) => ['box', [.05, 1.2, .05], [-1.05 + i * .3, 1, 0]]), ...[1.2, 1.95].map(y => ['box', [2.2, .05, .06], [0, y, 0]])],
  cupboard: [['box', [1.14, 1.91, .88], [0, 0, 0], WOOD], ['box', [.03, 1.7, .9], [0, .1, 0], '#4f341d']],
  'box.large': [['box', [1.72, .56, 1], [0, 0, 0], WOOD], ['box', [1.78, .18, 1.05], [0, .56, 0], DARK]],
  'box.small': [['box', [.92, .42, .7], [0, 0, 0], '#9a6b3e'], ['box', [.97, .13, .74], [0, .42, 0], DARK]],
  sleepingbag: [['box', [.9, .12, 1.8], [0, 0, -.18], '#5b5a3c'], ['box', [.7, .2, .4], [0, 0, .5], '#8c8a62']],
  autoturret: [...[[0, -.55], [.4, .4], [-.4, .4]].map(([x, z]) => ['box', [.12, .1, .12], [x, 0, z], '#4c5153']), ['cylinder', [.66, .45, .66], [0, .05, 0], '#7d4a3c'], ['cylinder', [.2, .25, .2], [0, .5, 0], '#4c5153'], ['box', [.3, .4, .35], [0, .7, 0], '#5d6652'], ['box', [.08, .08, .2], [0, 1, -.2], '#303436']],
  guntrap: [['box', [.44, .12, .9], [0, 0, .05], WOOD], ['box', [.3, .7, .12], [0, .12, .3], DARK], ['box', [.12, .12, 1.04], [0, .85, -.1], '#3a3d3f']], // fires towards -z
  furnace: [['cylinder', [.98, 1, .98], [0, 0, 0], '#8d7f6f'], ['cone', [.98, .6, .98], [0, 1, 0], '#75695c'], ['box', [.4, .4, .2], [0, .2, -.42], '#df7a2c']],
  workbench: [['box', [1.57, .2, .84], [0, .66, 0], WOOD], ['box', [.05, 2.2, .7], [-.75, 0, .07], STEEL], ['box', [.05, 2.2, .7], [.75, 0, .07], STEEL],
    ['box', [1.5, .9, .05], [0, 1.23, .42], DARK], ['box', [1.57, .07, .84], [0, 2.13, 0], WOOD]],
};
const LADDER = { metal: [['box', [.8, 2.9, .06], [0, -2.9, .45], '#59636a']], armored: [['box', [.8, 2.9, .06], [0, -2.9, .6], '#59636a'], ['box', [1.5, 1.6, .1], [0, .1, .7], '#59636a']] }; // what is left of a hatch's lid once it is open, in simple shapes: a ladder, and the armored one's upper half standing up
export const isHatch = p => p.type.startsWith('hatch');
export function shapesOf(p) {
  if (isHatch(p) && (p.rolled || p.moving)) return [...SHAPES[p.type].slice(0, -1), ...(p.moving ? [] : LADDER[p.grade] ?? LADDER.metal)];
  if (kind(p) === 'shape') return [[p.type, p.size || [1, 1, 1], [0, 0, 0], p.color]];
  if (PIECES[p.type]?.base) { // drawn down to the ground when it is raised
    const depth = Math.min(Math.max(p.pos[1], .2), FOUNDATION_DEPTH) + SLAB;
    return [PIECES[p.type].sides === 3 ? ['tri', [1, depth, 1], [0, SLAB - depth, 0]] : ['box', [3, depth, 3], [0, SLAB - depth, 0]]];
  }
  return SHAPES[p.type] ?? [];
}

// ---------- collisions: upright prisms { poly, lo, hi } ----------
function place(p, x, z) {
  const a = rad(yaw(p)), s = Math.sin(a), c = Math.cos(a);
  return [p.pos[0] + x * c + z * s, p.pos[2] - x * s + z * c];
}
const prism = (p, [x, y, z], [w, h, d]) => ({
  poly: [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => place(p, x + a / 2, z + b / 2)), lo: p.pos[1] + y, hi: p.pos[1] + y + h,
});
function solids(p) {
  if (kind(p) === 'stairs') {
    const { v, i } = data.pieces[p.type].mesh, out = [], at = n => [v[n * 3], v[n * 3 + 1], v[n * 3 + 2]];
    for (let n = 0; n < i.length; n += 3) {
      const t = [at(i[n]), at(i[n + 1]), at(i[n + 2])], ys = t.map(a => a[1] + p.pos[1]);
      out.push({ poly: t.map(a => place(p, a[0], a[2])), lo: Math.min(...ys), hi: Math.max(...ys) });
    }
    return out;
  }
  if (p.type === 'door.double' && p.swung) { // its halves stand open; only the frame is still in the way
    const a = rad(LEAF.open), u = [Math.cos(a), Math.sin(a)], t = LEAF.thick / 2;
    return [...shapesOf(p).filter(([, size]) => size[0] !== LEAF.wide).map(([, size, pos]) => prism(p, pos, size)), ...[-1, 1].map(s => ({
      poly: [[0, -t], [LEAF.wide, -t], [LEAF.wide, t], [0, t]].map(([l, n]) => place(p, s * (LEAF.wide - l * u[0] + n * u[1]), l * u[1] + n * u[0])), lo: p.pos[1], hi: p.pos[1] + 2.7 }))];
  }
  if (PIECES[p.type].peak) return Array.from({ length: 6 }, (_, n) => prism(p, [0, n * .5, -EAVE + (n + .5) * RUN / 6], [SIDE * (1 - (n + .5) / 6), .5, RUN / 6]));
  if (kind(p) === 'roof') return Array.from({ length: 6 }, (_, n) => prism(p, [0, n * .5, -1.25 + n * .5], [3, .5, .5]));
  if (shapesOf(p)[0]?.[0] === 'rim') {
    const [, [, high], [, y]] = shapesOf(p)[0], o = plateOutline(p), inner = o.map(v => [0, 1].map(k => p.pos[k * 2] + (v[k] - p.pos[k * 2]) * (1 - RIM * 2 * Math.sqrt(3) / SIDE)));
    return [...o.map((v, i) => { const n = (i + 1) % 3; return { poly: [v, o[n], inner[n], inner[i]], lo: p.pos[1] + y, hi: p.pos[1] + y + high }; }), ...shapesOf(p).slice(1).map(([, size, pos]) => prism(p, pos, size))];
  }
  return shapesOf(p).map(([shape, size, pos]) => shape === 'tri' ? { poly: plateOutline(p), lo: p.pos[1] + pos[1], hi: p.pos[1] + pos[1] + size[1] } : prism(p, pos, size));
}
/**
 * How a roof meets the roofs beside it, as the game does: ['left', 'right.0.triangle'] means nothing on its left and, on its right, a
 * triangle roof going straight on. Angles are the game's: below 0 the two turn towards each other, above 0 away from each other, which needs no filler.
 */
export function roofJoins(p, parts = []) {
  const foot = (o, s) => { const [x, z] = place(o, s * SIDE / 2, PIECES[o.type].peak ? -EAVE : -SIDE / 2); return [x, o.pos[1], z]; }, roofs = parts.filter(o => o !== p && kind(o) === 'roof');
  return [['right', -1], ['left', 1]].flatMap(([side, s]) => { // the game's left and right, with the eave towards you
    const next = roofs.filter(o => same(foot(o, -s), foot(p, s)));
    return next.length ? next.map(o => { const turn = rad(yaw(o) - yaw(p)); return `${side}.${Math.round(Math.atan2(-s * Math.sin(turn), Math.cos(turn)) * 18 / Math.PI) * 10 + 0}.${PIECES[o.type].peak ? 'triangle' : 'square'}`; }) : [side];
  });
}
/** The fillers of those joins as triangles in the roof's own space: its slope goes on to the line where it meets the neighbour's, half way between them. */
export function roofFill(type, joins) {
  const peak = PIECES[type].peak, deep = peak ? RUN : SIDE, z = peak ? -EAVE : -SIDE / 2;
  return joins.flatMap(j => {
    const [side, angle] = j.split('.'), s = side === 'left' ? 1 : -1, half = rad((180 - angle) / 2), from = rad(peak ? 60 : 90);
    if (angle === undefined || half <= from + .01) return [];
    const top = a => [s * (SIDE / 2 - deep / Math.tan(a)), STOREY, z + deep];
    return [[[s * SIDE / 2, 0, z], top(from), top(half)]];
  });
}
/** What a person walking around bumps into or stands on: upright prisms, and sloped triangles for stairs and roofs. */
export function walkShapes(p, parts) {
  const k = kind(p), at = ([x, y, z]) => { const [a, b] = place(p, x, z); return [a, p.pos[1] + y, b]; }, fill = () => roofFill(p.type, roofJoins(p, parts)).map(t => t.map(([x, y, z]) => at([x, y + .1, z])));
  if (k === 'stairs') {
    const { v, i } = data.pieces[p.type].mesh;
    return { prisms: [], tris: Array.from({ length: i.length / 3 }, (_, n) => [0, 1, 2].map(m => i[n * 3 + m] * 3).map(o => at([v[o], v[o + 1], v[o + 2]]))) };
  }
  if (PIECES[p.type].peak) return { prisms: [], tris: [[[-1.5, .1, -EAVE], [1.5, .1, -EAVE], [0, 3.1, PEAK]].map(at), ...fill()] };
  if (k === 'roof') {
    const [a, b, c, d] = [[-1.5, .1, -1.5], [1.5, .1, -1.5], [1.5, 3.1, 1.5], [-1.5, 3.1, 1.5]].map(at);
    return { prisms: [], tris: [[a, b, c], [a, c, d], ...fill()] };
  }
  return { prisms: k ? solids(p) : [], tris: [] };
}
const CIRCLE = 1 / Math.cos(Math.PI / 24); // a 24-sided outline drawn around the circle instead of inside it
/**
 * The shapes a deployable is checked with, all from the game. against: 'walls' or 'items' for the space it needs when it is placed, or
 * 'solid' for what it keeps others out of once it stands. They differ: a furnace may come nearer to a wall than to another furnace.
 */
function shapesFor(p, against) {
  const { volumes, solid, bounds } = data.items[p.type], list = against === 'solid' ? [solid ?? bounds] : volumes.filter(v => v[against]);
  return (list.length ? list : [volumes[0]]).map(({ c, e, round: circle }) => {
    const lo = p.pos[1] + c[1] - e[1], hi = p.pos[1] + c[1] + e[1];
    if (!circle) return { ...prism(p, [c[0], 0, c[2]], [e[0] * 2, 0, e[2] * 2]), lo, hi };
    const [x, z] = place(p, c[0], c[2]);
    return { poly: outline([x, 0, z], 0, 24, e[0] * CIRCLE), lo, hi };
  });
}
/** The box or circle that stops a deployable at walls while it is held: its drawn size, except where the game lets it nearer. */
const bodyOf = type => { const item = data.items[type]; return item.volumes.find(v => v.walls && (v.round || type === 'autoturret')) ?? item.bounds; }; // a turret's gun turns, so only its stand counts
const hits = (a, b) => a.lo < b.hi - .01 && b.lo < a.hi - .01 && cross(a.poly, b.poly, .01);
const near = (a, b) => Math.abs(a.pos[0] - b.pos[0]) < 4.5 && Math.abs(a.pos[2] - b.pos[2]) < 4.5;
const named = p => PIECES[p.type].name.toLowerCase();

/** The part that stops `part` from standing where it is, or null. Plain shapes never block. */
export function blocker(part, parts) {
  const k = kind(part);
  if (!k || k === 'shape') return null;
  const close = PIECES[part.type].base && crowds(part, parts);
  if (close) return close;
  const mine = k === 'item' ? { item: shapesFor(part, 'items'), other: shapesFor(part, 'walls') } : { item: solids(part) };
  return parts.find(o => {
    const ok = kind(o);
    if (o === part || !ok || ok === 'shape' || (k !== 'item' && ok !== 'item') || !near(part, o)) return false;
    const theirs = ok !== 'item' ? solids(o) : shapesFor(o, k === 'item' ? 'solid' : 'walls');
    return (ok === 'item' ? mine.item : mine.other).some(a => theirs.some(b => hits(a, b)));
  }) ?? null;
}

/** A part after one press of the game's rotate key. Returns { part } or { why } when it cannot turn. */
export function turned(part, parts) {
  const { by = 0, check } = kind(part) === 'shape' ? { by: -90 } : (data.pieces[part.type] ?? data.items[part.type])?.turn ?? {};
  if (!by) return { why: `The game does not let you turn a placed ${named(part)}.` };
  const rot = degrees(yaw(part) + by), next = { ...part, rot: Array.isArray(part.rot) ? [part.rot[0], rot, part.rot[2]] : rot };
  const block = check && blocker(next, parts.filter(p => p !== part));
  return block ? { why: `No room to turn: the ${named(block)} is in the way.` } : { part: next };
}

// ---------- snapping ----------
const FLIP = qy(180);
// foundations only join foundations here, and a socket without support is for a special case such as ramps
const holds = (piece, s) => s.male && !s.stability && s.support > 0 && (!piece.base || s.type === 1);

/**
 * Every free place a piece can go, found from the game's snap points. `turns` counts presses of the rotate key.
 * ways: true adds `ways` to each place where the piece can stand in several directions, for facing().
 */
export function candidates(type, parts, turns = 0, ways = false) {
  const piece = PIECES[type], back = inverse(OFFSET(type)), spots = new Map();
  for (const host of parts) {
    const there = data.pieces[host.type] && toWorld(host);
    for (const f of there ? socketsOf(host.type) : []) {
      if (!f.female || f.stability || f.dummy) continue;
      for (const m of socketsOf(type)) {
        if (!holds(piece, m) || m.type !== f.type) continue;
        const target = mul(there, f), from = inverse(m);
        if (f.male) target.q = qmul(target.q, FLIP); // two-way sockets meet face to face
        for (let a = 0; a < (m.step ? 360 : 1); a += m.step || 1) {
          const way = mul(target, { p: [0, 0, 0], q: qz(a) }), t = mul(mul(way, from), back);
          if (turnBy(t.q, [0, 1, 0])[1] < .999) continue; // only upright
          const n = forward(t), c = { type, pos: t.p.map(round), rot: degrees(Math.round(Math.atan2(n[0], n[2]) * 180 / Math.PI * 100) / 100) };
          // hard sides face away from the plate below, and follow the wall below; doors follow their doorway
          c.out = !['wall', 'door'].includes(piece.kind) ? 0 : kind(host) === 'wall' ? (degrees(c.rot - yaw(host)) < 1 ? 1 : -1)
            : n[0] * (c.pos[0] - host.pos[0]) + n[2] * (c.pos[2] - host.pos[2]);
          if (m.step) c.way = turnBy(way.q, [0, 1, 0]);
          if (piece.kind === 'door') c.half = turnBy(target.q, piece.sides ? [0, 1, 0] : [-1, 0, 0]); // the half of the doorway, frame or window this snap point is picked by (its selectCenter in the game)
          const key = c.pos.map(x => Math.round(x * 10)).join();
          const list = spots.get(key) ?? spots.set(key, []).get(key);
          const twin = list.find(o => { const d = degrees(o.rot - c.rot); return d < 1 || d > 359; });
          if (!twin) list.push(c); else twin.out = Math.max(twin.out, c.out);
        }
      }
    }
  }
  const out = [];
  for (const list of spots.values()) {
    list.sort((a, b) => b.out - a.out || a.rot - b.rot);
    const { out: _, way, half, ...c } = list[turns % list.length];
    if (taken(c, parts)) continue;
    if (ways && list.length > 1 && list.every(o => o.way || o.half)) c.ways = list.map(o => ({ rot: o.rot, way: o.way, half: o.half, flat: !!piece.sides && piece.kind === 'door' }));
    out.push(c);
  }
  return out;
}
/**
 * Which way a piece stands when someone builds it on foot, looking along dir: of the ways its snap point allows, the one that
 * points along the view, so a wall shows you its soft side. The steps and directions are the game's; that the view decides is
 * from memory of the game's code. Nothing else turns a piece, except the rotate key.
 * A door, or anything else that hangs in a wall, instead follows the half of its opening that is looked at, from eye to the spot at pos: the game has a snap point for each.
 */
export function facing(ways, dir, turns = 0, eye, pos) {
  let to = dir;
  if (ways[0].half) { // where the view meets the doorway, seen from its middle
    const [x, , z] = ways[0].half, deep = dir[0] * z - dir[2] * x, t = ways[0].flat ? (pos[1] - eye[1]) / dir[1] : ((pos[0] - eye[0]) * z - (pos[2] - eye[2]) * x) / deep;
    to = eye.map((v, i) => v + dir[i] * (t > 0 && t < 50 ? t : 5) - pos[i]);
  }
  const along = w => (w.half ?? w.way).reduce((sum, v, i) => sum + v * (w.half && i === 1 ? 0 : to[i]), 0), first = ways.reduce((a, b) => along(b) > along(a) + 1e-6 ? b : a);
  const order = [...ways].sort((a, b) => degrees(a.rot - first.rot) - degrees(b.rot - first.rot));
  return order[turns % order.length].rot;
}
/** Whether another building piece already fills this spot. */
function taken(c, parts) {
  const k = kind(c), piece = PIECES[c.type], y = c.pos[1];
  if (piece.base && (y < -.01 || y > FOUNDATION_DEPTH - .02)) return true; // its corners must end below the ground: on flat land that leaves one step of 1.5 m up, only slopes allow a second
  return parts.some(p => {
    const other = PIECES[p.type], ok = other?.kind, gap = y - p.pos[1];
    if (piece.base && other?.base && Math.abs(gap) > 1.6 && besides(p, c)) return true; // neighbours are at most one step of 1.5 m apart
    if (k === 'plate' && ok === 'plate') {
      const clash = piece.base && other.base ? true : piece.base ? gap > -.3 && gap < FOUNDATION_DEPTH
        : other.base ? -gap > -.3 && -gap < FOUNDATION_DEPTH : Math.abs(gap) < .5;
      return clash && overlaps(p, c);
    }
    if (piece.base && ok === 'wall') return walledIn(c, p);
    if (k === 'wall' && other?.base) return walledIn(p, c);
    if (k !== ok) return false;
    if (k === 'wall') return same([p.pos[0], 0, p.pos[2]], [c.pos[0], 0, c.pos[2]]) && gap < other.height - .05 && -gap < piece.height - .05;
    if (k === 'roof') { // a square and a triangle roof on one edge, going the same way, would lie in each other
      const turn = Math.abs(degrees(yaw(p) - yaw(c) + 180) - 180), foot = o => { const [x, z] = place(o, 0, PIECES[o.type].peak ? -EAVE : -SIDE / 2); return [x, o.pos[1], z]; };
      return same(p.pos, c.pos) || (turn < 1 && same(foot(p), foot(c)));
    }
    return same(p.pos, c.pos) && (k !== 'door' || slot(p) === slot(c));
  });
}
/** The kind of snap point something hangs from: a window has one for bars and another for an embrasure, so it can hold both. */
const slot = p => data.pieces[p.type].sockets.find(s => s.male).type;

// ---------- stability ----------
/**
 * Stability of every part from 0 to 1, in the order they were built, or null for parts that have none (deployables, doors, shapes).
 * The support values are the game's. How they combine is our reading of it: each attachment passes on its support
 * times the stability of whatever it is attached to, choosing the neighbour closest to the ground.
 * It agrees with every in-game reading so far (see tests/stability-estimate.json).
 */
export function stability(parts) {
  const cells = new Map(), key = (x, y, z) => `${x},${y},${z}`, nodes = [];
  parts.forEach((p, i) => {
    if (!['plate', 'wall', 'roof', 'stairs'].includes(kind(p))) return;
    const t = toWorld(p), node = { i, ground: !!PIECES[p.type].base && p.pos[1] <= FOUNDATION_DEPTH, links: [], steps: Infinity, value: 0 };
    node.sockets = socketsOf(p.type).map(s => ({ ...s, ...mul(t, s), node }));
    nodes.push(node);
    for (const s of node.sockets) {
      if (!s.female || s.noStability) continue;
      const spread = s.stability ? .05 : .02, r = (x, d) => Math.floor((x + d) / .5);
      const seen = new Set();
      for (const dx of [-spread, spread]) for (const dy of s.stability ? Array.from({ length: Math.ceil(s.size[1] / .5) + 1 }, (_, n) => n * .5 - s.size[1] / 2) : [-spread, spread]) for (const dz of [-spread, spread]) {
        const k = key(r(s.p[0], dx), s.stability ? `s${r(s.p[1], dy)}` : r(s.p[1], dy), r(s.p[2], dz));
        if (seen.has(k)) continue;
        seen.add(k);
        (cells.get(k) ?? cells.set(k, []).get(k)).push(s);
      }
    }
  });
  const meets = (m, f) => {
    if (m.node === f.node || !!m.stability !== !!f.stability) return false;
    if (m.stability) return Math.hypot(m.p[0] - f.p[0], m.p[2] - f.p[2]) < .1 && Math.abs(m.p[1] - f.p[1]) < (m.size[1] + f.size[1]) / 2 - .01;
    if (m.type !== f.type || !same(m.p, f.p, .02)) return false;
    const a = forward(m), b = forward(f), dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return dot > .999 || ((f.male || m.female) && dot < -.999);
  };
  for (const n of nodes) for (const m of n.sockets) {
    if (!m.male || !m.support) continue;
    const found = new Set();
    for (const dy of m.stability ? [-1, -.5, 0, .5, 1] : [0]) {
      const k = key(Math.floor(m.p[0] / .5), `${m.stability ? 's' : ''}${Math.floor((m.p[1] + dy) / .5)}`, Math.floor(m.p[2] / .5));
      for (const f of cells.get(k) ?? []) if (meets(m, f)) found.add(f.node);
    }
    if (found.size) n.links.push({ support: m.support, to: [...found] });
  }
  // distance from the ground, then support spreads upward from the ground until it settles
  for (const n of nodes) if (n.ground) n.steps = 0;
  for (let moved = true; moved;) {
    moved = false;
    for (const n of nodes) for (const l of n.links) for (const o of l.to) if (o.steps + 1 < n.steps) { n.steps = o.steps + 1; moved = true; }
  }
  for (const n of nodes) {
    n.value = n.ground ? 1 : 0;
    // Between neighbours equally far from the ground, the one that was connected first counts, so build order can matter.
    // Those already there when the piece goes up connect together, and then a floor comes before a wall. Both read in the game.
    const joined = o => Math.max(o.i, n.i), plate = o => kind(parts[o.i]) === 'plate' ? 0 : 1;
    for (const l of n.links) l.to.sort((a, b) => a.steps - b.steps || joined(a) - joined(b) || plate(a) - plate(b) || a.i - b.i);
  }
  // What a piece gives a neighbour leaves out what that neighbour gives it. In-game readings need this:
  // two walls at a corner show 77%, three on one foundation show 78, 84 and 78%, in any build order.
  const gives = (b, to) => b.ground ? 1 : Math.min(1, b.links.reduce((sum, l) => sum + l.support * (l.to.find(o => o !== to)?.value ?? 0), 0));
  const order = nodes.filter(n => !n.ground).sort((a, b) => a.steps - b.steps);
  for (let round = 0, moved = 1; moved > 5e-4 && round < 500; round++) {
    moved = 0;
    for (const n of order) {
      const v = Math.min(1, n.links.reduce((sum, l) => sum + l.support * gives(l.to[0], n), 0));
      moved = Math.max(moved, Math.abs(v - n.value));
      n.value = v;
    }
  }
  const out = parts.map(() => null);
  for (const n of nodes) out[n.i] = n.value;
  return out;
}

/** Everything wrong with a model: [{ index, text }]. Pass stability() in when it is already worked out. */
export function problems(parts, stable = stability(parts)) {
  const out = [];
  parts.forEach((p, index) => {
    const k = kind(p);
    if (stable[index] !== null && stable[index] < COLLAPSE) out.push({ index, text: `${PIECES[p.type].name} would collapse` });
    if (k === 'door' && !parts.some(w => w.type === PIECES[p.type].host && same(w.pos, p.pos))) out.push({ index, text: `${PIECES[p.type].name} has no ${PIECES[PIECES[p.type].host].name.toLowerCase()}` });
    if (PIECES[p.type]?.base && crowds(p, parts.slice(0, index))) out.push({ index, text: `${PIECES[p.type].name} is too close to another foundation` });
    if (PIECES[p.type]?.base && parts.some(o => kind(o) === 'wall' && walledIn(p, o))) out.push({ index, text: `${PIECES[p.type].name} goes down where a wall stands` });
    if (k === 'item') { const b = blocker(p, parts.filter((o, i) => i < index || kind(o) !== 'item')); // each was placed beside the earlier ones
       if (b) out.push({ index, text: `${PIECES[p.type].name} overlaps a ${named(b)}` });
       if (p.pos[1] > .05 && !parts.some(o => standsOn(p, o))) out.push({ index, text: `${PIECES[p.type].name} floats: there is no floor under it` }); }
  });
  return out;
}

/** Whether a deployable stands on a floor or foundation, and whether a door hangs in a frame. */
const standsOn = (p, o) => kind(o) === 'plate' && Math.abs(o.pos[1] + SLAB - p.pos[1]) < .12 && cross(outline(p.pos, 0, 4, .05), plateOutline(o), 0);
const hangsIn = (p, o) => o.type === PIECES[p.type].host && same(o.pos, p.pos);
// Deployable snapping (Shift). The paddings are the game's: how far past flush a corner goes, and a box beside a box. How near counts is an estimate.
const SNAP = .6, CORNER = { 'box.large': -.021, sleepingbag: 0 }, BESIDE = { 'box.large': -.001, furnace: .01 };
/** The upright sides something can be put against: { n: outward direction, at: middle, half: half its width, o: whose } in (x, z). */
function sides(parts, y) {
  const out = [];
  for (const o of parts) {
    const k = kind(o), b = k === 'wall' ? { c: [0, 0, 0], e: [SIDE / 2, 0, data.pieces[o.type].bounds.e[0]] } : k === 'item' ? data.items[o.type]?.bounds : null, top = k === 'wall' ? PIECES[o.type].height : .2;
    if (!b || o.pos[1] > y + .15 || o.pos[1] + top < y + .15) continue;
    const a = rad(yaw(o)), x = [Math.cos(a), -Math.sin(a)], z = [Math.sin(a), Math.cos(a)], mid = [0, 1].map(i => o.pos[i * 2] + x[i] * b.c[0] + z[i] * b.c[2]);
    for (const [n, deep, half] of [[z, b.e[2], b.e[0]], [x, b.e[0], b.e[2]]].slice(0, k === 'wall' ? 1 : 2)) for (const s of [1, -1]) out.push({ n: n.map(v => v * s), at: mid.map((v, i) => v + n[i] * s * deep), half, o });
  }
  return out;
}
/**
 * Puts a deployable flush against the nearest wall or other deployable, its back to it and then turned by quarter turns, and into
 * the corner or against the neighbour when one is near as well. Null when nothing is near. Along a wall it otherwise stays where it is aimed.
 */
function snapped(part, parts, turns) {
  const { c, e } = data.items[part.type].bounds, all = sides(parts, part.pos[1]), dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  const fit = rot => { // how far its box reaches from pos in a direction
    const a = rad(rot), x = [Math.cos(a), -Math.sin(a)], z = [Math.sin(a), Math.cos(a)];
    return d => dot(d, x) * c[0] + dot(d, z) * c[2] + Math.abs(dot(d, x)) * e[0] + Math.abs(dot(d, z)) * e[2];
  };
  let pos = [part.pos[0], part.pos[2]], best = null;
  for (const s of all) {
    const rot = Math.atan2(s.n[0], s.n[1]) * 180 / Math.PI + 180 + turns * 90, reach = fit(rot), from = pos.map((v, i) => v - s.at[i]), away = dot(from, s.n), along = Math.abs(dot(from, [s.n[1], -s.n[0]]));
    if (away < (kind(s.o) === 'wall' ? 0 : -.3) || along > s.half + .1) continue;
    const gap = away - reach(s.n.map(v => -v));
    if (gap < SNAP && (!best || gap < best.gap - .001)) best = { s, rot, reach, gap };
  }
  if (!best) return null;
  const beside = o => o.type === part.type ? BESIDE[part.type] ?? 0 : 0, { s, rot, reach } = best, back = s.n.map(v => -v);
  const move = (n, by) => { pos = pos.map((v, i) => v - n[i] * by); };
  move(s.n, best.gap - beside(s.o));
  let next = null;
  for (const q of all) { // the wall of the corner, or the neighbour in the same row
    if (q === s || q.o === s.o || Math.abs(dot(q.n, s.n)) > .05) continue;
    const from = pos.map((v, i) => v - q.at[i]), across = dot(from, s.n), lo = -reach(back), hi = reach(s.n);
    const gap = dot(from, q.n) - reach(q.n.map(v => -v)), least = kind(q.o) === 'wall' ? -reach(q.n.map(v => -v)) : -.3 - reach(q.n.map(v => -v));
    if (across + hi < -q.half + .02 || across + lo > q.half - .02 || gap < least || gap > SNAP || (gap < -SNAP && kind(q.o) !== 'wall')) continue;
    if (!next || Math.abs(gap) < Math.abs(next.gap)) next = { q, gap };
  }
  if (next) move(next.q.n, next.gap - (kind(next.q.o) === 'wall' ? CORNER[part.type] ?? -.01 : beside(next.q.o)));
  else if (kind(s.o) === 'item') { // alone against a deployable: level with it when nearly so
    const t = [s.n[1], -s.n[0]], off = dot(pos.map((v, i) => v - s.at[i]), t);
    if (Math.abs(off) < .3) move(t, off);
  }
  // a wall at another angle stops it too: back along the first wall until it only touches
  const t = [s.n[1], -s.n[0]], box = bodyOf(part.type);
  for (const q of all) {
    const lean = dot(t, q.n);
    if (kind(q.o) !== 'wall' || q.o === s.o || Math.abs(lean) < .05 || Math.abs(dot(q.n, s.n)) < .05 || dot([part.pos[0] - q.at[0], part.pos[2] - q.at[1]], q.n) < 0) continue; // only the face on the side that is aimed at
    const gap = dot(pos.map((v, i) => v - q.at[i]), q.n) - (box.round ? box.e[0] : reach(q.n.map(v => -v)));
    if (gap > -.001) continue;
    const here = box.round ? { poly: outline([pos[0], 0, pos[1]], 0, 24, box.e[0] * CIRCLE), lo: part.pos[1] + .01, hi: part.pos[1] + box.e[1] * 2 } : prism({ pos: [pos[0], part.pos[1], pos[1]], rot }, [box.c[0], .01, box.c[2]], [box.e[0] * 2, box.e[1] * 2, box.e[2] * 2]);
    if (solids(q.o).some(w => hits(here, w))) move(t, gap / lean);
  }
  return { pos: [pos[0], part.pos[1], pos[1]], rot };
}
/**
 * Placed freely (no Shift) and reaching into a wall: the same direction, moved straight out until it only touches, so it slides along the
 * wall as you aim. Our own help at the user's request. Gives part itself when it is clear, or when no clear place is found.
 */
function guided(part, parts) {
  const walls = sides(parts.filter(o => kind(o) === 'wall' && near(part, o)), part.pos[1]), { c, e, round: circle } = bodyOf(part.type), a = rad(part.rot);
  const x = [Math.cos(a), -Math.sin(a)], z = [Math.sin(a), Math.cos(a)], dot = (u, v) => u[0] * v[0] + u[1] * v[1];
  const from = [part.pos[0], part.pos[2]], body = pos => circle ? { poly: outline([pos[0], 0, pos[1]], 0, 24, e[0] * CIRCLE), lo: part.pos[1] + .01, hi: part.pos[1] + e[1] * 2 }
    : prism({ pos: [pos[0], part.pos[1], pos[1]], rot: part.rot }, [c[0], .01, c[2]], [e[0] * 2, e[1] * 2, e[2] * 2]);
  let pos = from;
  for (let n = 0; n < 30; n++) {
    let worst = null;
    for (const s of walls) {
      if (dot(from.map((v, i) => v - s.at[i]), s.n) < 0) continue; // the far face
      const gap = dot(pos.map((v, i) => v - s.at[i]), s.n) - (circle ? e[0] : Math.abs(dot(s.n, x)) * e[0] + Math.abs(dot(s.n, z)) * e[2] - dot(s.n, x) * c[0] - dot(s.n, z) * c[2]);
      if (gap < -.001 && (!worst || gap < worst.gap) && solids(s.o).some(w => hits(body(pos), w))) worst = { s, gap };
    }
    if (!worst) return { ...part, pos: [pos[0], part.pos[1], pos[1]] };
    pos = pos.map((v, i) => v - worst.s.n[i] * worst.gap);
  }
  return part;
}
const ON_BUILDING = new Set(['cupboard', 'autoturret', 'guntrap']); // what stands under these must be part of a building; the others also accept the ground (the game's placement checks)
// Where something solid must be under a deployable, beside its middle: [across, deep] in metres, read from the game's placement checks.
const UNDER = { cupboard: [[.6, .43], [.6, -.38], [-.57, -.41], [-.58, .42]], 'box.large': [[0, .17], [0, -.17], [.17, 0], [-.17, 0]], 'box.small': [[.15, 0], [-.15, 0]], furnace: [[.031, .019], [-.128, -.29], [.254, -.284], [.283, .201], [-.202, .231]], guntrap: [[-.016, -.307], [-.164, .356], [.217, .356]], autoturret: [[0, -.595], [.418, .43], [-.438, .425]], sleepingbag: [[-.444, -.909], [.285, -.947], [.39, .46], [-.41, .502]] };
/**
 * Where a deployable goes when placed on foot: looking from eye along dir, turned yaw degrees to face you. hit: { part, distance } of the piece
 * looked at, if any. Returns { pos, rot, why }, or null when there is nothing to stand on within reach (4 m in the game). Only floors,
 * foundations and the ground count. The tool cupboard and the auto turret have to be on a building. turns: quarter turns from the rotate key. snap: line it up with what is near; without it, it only slides along walls it would reach into.
 */
export function deployAt(type, parts, eye, dir, yaw, hit, turns = 0, snap = false) {
  if (type === 'cupboard') turns *= 2; // towards you or away, never sideways: reported by the user
  const down = dir[1] < -.01 ? -eye[1] / dir[1] : Infinity, far = Math.min(down, hit?.distance ?? Infinity);
  if (far > 4) return null;
  const at = eye.map((v, i) => v + dir[i] * far), plate = far < down && kind(hit.part) === 'plate' ? hit.part : null, y = plate ? plate.pos[1] + SLAB : 0;
  if (far < down && (!plate || Math.abs(at[1] - y) > .08)) return null; // a wall, the side of a foundation or the ceiling
  const free = { type, pos: [at[0], y, at[2]], rot: yaw + turns * 90 }, put = (snap && snapped(free, parts, turns)) || guided(free, parts);
  const rot = degrees(Math.round(put.rot * 100) / 100), pos = put.pos.map(round), a = rot * Math.PI / 180;
  const floors = parts.filter(o => kind(o) === 'plate' && Math.abs(o.pos[1] + SLAB - y) < .12).map(plateOutline);
  const over = ([x, z]) => floors.some(f => cross(outline([pos[0] + Math.cos(a) * x + Math.sin(a) * z, 0, pos[2] - Math.sin(a) * x + Math.cos(a) * z], 0, 4, .01), f, 0));
  const why = ON_BUILDING.has(type) && !plate ? 'Needs a floor or foundation' : plate && !(UNDER[type] ?? []).every(over) ? 'Too close to the edge' : '';
  return { pos, rot, why };
}
/** Whether a deployable lost the floor it stood on: before are the parts as they were. One that never stood on a floor, such as on the ground, has nothing to lose. */
export const stranded = (p, parts, before) => kind(p) === 'item' && before.some(o => standsOn(p, o)) && !parts.some(o => standsOn(p, o));
/**
 * What is left once everything without enough support has come down: { left, fallen }. Doors go with their frame and
 * deployables with the floor they stood on. Pieces are dropped in rounds, because each loss can weaken others.
 * before: the parts as they were before something was taken away, to know which floors are missing.
 */
export function settle(parts, before = parts) {
  const holds = (p, list) => kind(p) === 'door' ? list.some(w => hangsIn(p, w)) : !stranded(p, list, before);
  let left = parts;
  for (;;) {
    const now = stability(left), keep = left.filter((p, i) => now[i] === null ? holds(p, left) : now[i] >= COLLAPSE);
    if (keep.length === left.length) return { left, fallen: parts.filter(p => !left.includes(p)) };
    left = keep;
  }
}

/** The whole build a part belongs to: everything joined to it by snap points, directly or through other pieces, with the doors in it and the deployables on it. */
export function attached(part, parts) {
  const spots = new Map(parts.map(p => [p, data.pieces[p.type] && kind(p) !== 'door' ? (t => socketsOf(p.type).map(s => ({ ...s, ...mul(t, s) })))(toWorld(p)) : []]));
  const joined = (a, b) => kind(a) === 'door' ? hangsIn(a, b) : kind(b) === 'door' ? hangsIn(b, a) : kind(a) === 'item' ? standsOn(a, b) : kind(b) === 'item' ? standsOn(b, a)
    : Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2]) < 5 && spots.get(a).some(m => spots.get(b).some(f => ((m.male && f.female) || (m.female && f.male)) && !m.stability === !f.stability
      && (m.stability ? Math.hypot(m.p[0] - f.p[0], m.p[2] - f.p[2]) < .1 && Math.abs(m.p[1] - f.p[1]) < (m.size[1] + f.size[1]) / 2 - .01 : m.type === f.type && same(m.p, f.p))));
  const found = new Set([part]);
  for (const p of found) for (const o of parts) if (!found.has(o) && joined(p, o)) found.add(o); // a Set also visits what is added on the way
  return parts.filter(p => found.has(p));
}

// ---------- materials ----------
const BARS_RECIPE = { wood: 'wall.window.bars.wood', metal: 'wall.window.bars.metal', armored: 'wall.window.bars.toptier' };
const DOUBLE_RECIPE = { wood: 'door.double.hinged.wood', metal: 'door.double.hinged.metal', armored: 'door.double.hinged.toptier' };
const HATCH_RECIPE = p => `floor.${PIECES[p.type].sides === 3 ? 'triangle.' : ''}ladder.hatch${p.grade === 'armored' ? '.toptier' : ''}`;
const DOOR_RECIPE = { wood: 'door.hinged.wood', metal: 'door.hinged.metal', armored: 'door.hinged.toptier' };
export function costOf(p) {
  const k = kind(p), piece = data.pieces[p.type];
  if (k === 'item') return data.recipes[PIECES[p.type].icon];
  if (k === 'door') return data.recipes[isHatch(p) ? HATCH_RECIPE(p) : p.type.startsWith('embrasure') ? `shutter.metal.embrasure.${p.type.endsWith('h') ? 'a' : 'b'}` : p.type === 'bars' ? BARS_RECIPE[p.grade] : p.type === 'door.double' ? DOUBLE_RECIPE[p.grade] : p.type === 'door' ? DOOR_RECIPE[p.grade] : 'wall.frame.garagedoor'] ?? [];
  if (!piece || !data.grades[p.grade]) return [];
  // the game rounds each piece up; the small nudge undoes float error in multipliers such as 0.7
  const at = g => data.grades[g].cost.map(([item, n]) => [item, Math.ceil(n * piece.cost - 1e-4)]);
  return p.grade === 'twig' ? at('twig') : [...at('twig'), ...at(p.grade)]; // everything is placed as twig first
}
/** Total materials as [[item short name, amount]], largest first. */
export function materials(parts) {
  const sum = new Map();
  for (const p of parts) for (const [item, n] of costOf(p)) sum.set(item, (sum.get(item) || 0) + n);
  return [...sum].sort((a, b) => b[1] - a[1]);
}
