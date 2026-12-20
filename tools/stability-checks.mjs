// Small builds to copy in the game and read with the hammer, with the piece to read highlighted.
//   node tools/stability-checks.mjs        list the checks and what the editor expects
//   node tools/stability-checks.mjs 3      put check 3 in models/stability-check.json; an open editor follows along
import fs from 'node:fs';
import { candidates, stability, problems, PIECES, COLLAPSE } from '../public/model-snap.js';

const flat = (c, x, z) => Math.hypot(c.pos[0] - x, c.pos[2] - z);
/** Adds the offered spot nearest to x, y, z that passes the test. */
function add(parts, type, [x, y, z], ok = () => true) {
  const spots = [0, 1, 2, 3].flatMap(t => candidates(type, parts, t)).filter(c => Math.abs(c.pos[1] - y) < .06 && ok(c)).sort((a, b) => flat(a, x, z) - flat(b, x, z));
  if (!spots.length || flat(spots[0], x, z) > 1) throw new Error(`${type} does not fit near ${x}, ${y}, ${z}`);
  parts.push({ ...spots[0], grade: 'stone' });
  return parts.length - 1;
}
const box = () => { const p = [{ type: 'foundation', pos: [0, .5, 0], rot: 0, grade: 'stone' }]; for (const [x, z] of [[0, 1.5], [0, -1.5], [1.5, 0], [-1.5, 0]]) add(p, 'wall', [x, .5, z]); return p; };
const deck = () => { const p = box(); add(p, 'floor', [0, 3.5, 0]); return p; };
const tri = () => { const p = [{ type: 'foundation.triangle', pos: [0, .5, 0], rot: 0, grade: 'stone' }]; for (let i = 0; i < 3; i++) { const c = candidates('wall', p)[0]; p.push({ ...c, grade: 'stone' }); } return p; };

// What the game showed, by check number. Add each reading here, as a list in the same order when there are several.
// What the game showed. 'falls': it destroyed the piece on placement.
const READ = { 1: 22, 2: 5, 3: 29, 4: 87, 5: 26, 6: 86, 7: 86, 8: 70, 9: [78, 78], 10: [32, 57], 11: 9, 12: 9, 13: 16, 14: 21, 15: 16, 16: 19, 17: 14, 19: [77, 78, 62], 22: [70, 18, 49], 23: 24, 24: 'falls', 25: 'falls', 26: [70, 70, 35], 27: [86, 74, 61, 29] };
/**
 * Builds on foundations at [x, z], then follows the steps: [type, x, y, z], with '?' last to have the piece read at the end.
 * '-' in front takes the piece at that spot away again. Returns the parts, the indexes to read, and the steps for the player.
 */
const make = (at, todo) => {
  const p = at.map(([x, z]) => ({ type: 'foundation', pos: [x, .5, z], rot: 0, grade: 'stone' })), ask = [], steps = p.map(add => ({ add }));
  for (const t of todo) {
    if (t[0] === '-') {
      const i = p.findIndex(q => q.type === t[1] && near(q, t.slice(2)));
      if (i < 0) throw new Error(`nothing to remove at ${t}`);
      steps.push({ remove: p.splice(i, 1)[0] });
      continue;
    }
    const [type, x, y, z, q] = t, part = p[add(p, type, [x, y, z])];
    steps.push({ add: part });
    if (q) ask.push(part);
  }
  for (const read of ask) steps.push({ read });
  return [p, ask.map(q => p.indexOf(q)), steps];
};
const near = (c, [x, y, z]) => Math.hypot(c.pos[0] - x, c.pos[1] - y, c.pos[2] - z) < .1;
const W = 'wall', H = 'wall.half', F = 'floor', TWO = [[0, 0], [3, 0]];
const CHECKS = [
  ['Floor sticking out', () => { const p = deck(); return [p, add(p, 'floor', [3, 3.5, 0])]; }],
  ['Second floor further out', () => { const p = deck(); add(p, 'floor', [3, 3.5, 0]); return [p, add(p, 'floor', [6, 3.5, 0])]; }],
  ['Triangle floor sticking out', () => { const p = deck(); return [p, add(p, 'floor.triangle', [2.4, 3.5, 0])]; }],
  ['Floor frame on four walls', () => { const p = box(); return [p, add(p, 'floor.frame', [0, 3.5, 0])]; }],
  ['Roof on four walls', () => { const p = box(); return [p, add(p, 'roof', [0, 3.5, 0])]; }],
  ['Wall on a triangle foundation', () => { const p = tri(); return [p, 1]; }],
  ['Triangle floor on three walls', () => { const p = tri(); return [p, add(p, 'floor.triangle', [0, 3.5, 0])]; }],
  ['L-shaped stairs on a foundation', () => { const p = [{ type: 'foundation', pos: [0, .5, 0], rot: 0, grade: 'stone' }]; return [p, add(p, 'stairs.l', [0, candidates('stairs.l', p)[0].pos[1], 0])]; }],
  // From here on, each build gives a different answer under some other plausible rule, which is why it is here.
  ['Three walls meeting in a T', () => make(TWO, [[W, 0, .5, 1.5, '?'], [W, 3, .5, 1.5], [W, 1.5, .5, 0, '?']])], // does a wall end count one neighbour or all?
  ['Upper walls, one over a wall and one over nothing', () => make([[0, 0]], [[W, 0, .5, 1.5], [W, 1.5, .5, 0], [F, 0, 3.5, 0], [W, 0, 3.5, -1.5, '?'], [W, 1.5, 3.5, 0, '?']])], // wall and floor under one wall
  ['Floor joined to a floor and the middle of a wall', () => make([[0, 0]], [[W, 0, .5, -1.5], [H, 1.5, .5, 0], [F, 0, 3.5, 0], [W, 1.5, 2, 0], [F, 3, 3.5, 0, '?']])], // two supports equally far from the ground: which one counts?
  ['The same, with the tall wall built before the first floor', () => make([[0, 0]], [[W, 0, .5, -1.5], [H, 1.5, .5, 0], [W, 1.5, 2, 0], [F, 0, 3.5, 0], [F, 3, 3.5, 0, '?']])], // does build order break the tie?
  ['Floor on the middle of a wall, after taking the first floor away', () => make([[0, 0]], [[W, 0, .5, -1.5], [H, 1.5, .5, 0], [W, 1.5, 2, 0], [F, 0, 3.5, 0], [F, 3, 3.5, 0, '?'], ['-', F, 0, 3.5, 0]])], // does the middle of a wall hold a floor on this side at all?
  ['The same tie, with the floor stronger than the wall', () => make([[0, 0]], [[W, 0, .5, -1.5], [W, 0, .5, 1.5], [W, -1.5, .5, 0], [H, 1.5, .5, 0], [W, 1.5, 2, 0], [F, 0, 3.5, 0], [F, 3, 3.5, 0, '?']])], // does a tie go to the floor, or to the weaker one?
  ['The first floor taken away and put back', () => make([[0, 0]], [[W, 0, .5, -1.5], [H, 1.5, .5, 0], [W, 1.5, 2, 0], [F, 0, 3.5, 0], [F, 3, 3.5, 0, '?'], ['-', F, 0, 3.5, 0], [F, 0, 3.5, 0]])], // looks like check 12, but the wall was connected first
  ['Put back, then strengthened with one more wall', () => make([[0, 0]], [[W, 0, .5, -1.5], [H, 1.5, .5, 0], [W, 1.5, 2, 0], [F, 0, 3.5, 0], [F, 3, 3.5, 0, '?'], ['-', F, 0, 3.5, 0], [F, 0, 3.5, 0], [W, 0, .5, 1.5]])], // 14 if the game had only failed to recalculate
  ['The same, without taking the first floor away', () => make([[0, 0]], [[W, 0, .5, -1.5], [H, 1.5, .5, 0], [W, 1.5, 2, 0], [F, 0, 3.5, 0], [F, 3, 3.5, 0, '?'], [W, 0, .5, 1.5]])],
  ['Two floors sharing one wall', () => make(TWO, [[W, 1.5, .5, 0], [F, 0, 3.5, 0, '?'], [F, 3, 3.5, 0]])], // wall and floor on one edge
  ['Two half walls next to a full wall', () => make([[0, 0]], [[W, 0, .5, 1.5, '?'], [H, 1.5, .5, 0, '?'], [H, 1.5, 2, 0, '?']])], // two neighbours on one wall end
  ['Three floors between two walls', () => make([[0, 0], [3, 0], [6, 0]], [[W, -1.5, .5, 0], [W, 7.5, .5, 0], [F, 0, 3.5, 0, '?'], [F, 6, 3.5, 0], [F, 3, 3.5, 0, '?']])], // support passed back and forth
  ['Wall on the edge of an overhang', () => { const p = deck(); add(p, 'floor', [3, 3.5, 0]); return [p, add(p, 'wall', [4.5, 3.5, 0])]; }],
  // Pieces never read in the game before.
  ['Wall frame with a floor on it', () => make([[0, 0]], [['wall.frame', 0, .5, 1.5, '?'], [F, 0, 3.5, 0, '?'], [W, 0, 3.5, 1.5, '?']])],
  ['U-shaped stairs on a floor', () => make([[0, 0]], [[W, 0, .5, 1.5], [W, 0, .5, -1.5], [F, 0, 3.5, 0], ['stairs.u', 0, 3.6, 0, '?']])],
  ['Floor that should collapse', () => make([[0, 0]], [[W, 0, .5, -1.5], [F, 0, 3.5, 0], [F, 3, 3.5, 0, '?']])], // under 5%: does the game let it stand?
  ['Floor just under the collapse limit', () => make([[0, 0]], [[W, 0, .5, -1.5], [W, 1.5, .5, 0], [F, 0, 3.5, 0], [F, 3, 3.5, 0], [F, 6, 3.5, 0, '?']])], // would show 5% if it stood
  ['Doorway and window', () => make([[0, 0]], [['wall.doorway', 0, .5, 1.5, '?'], ['wall.window', 0, .5, -1.5, '?'], [F, 0, 3.5, 0, '?']])],
  // Bigger: does the rule hold when support can come from many sides?
  ['Two by two base with an open middle', () => make([[0, 0], [3, 0], [0, 3], [3, 3]], [[W, 0, .5, -1.5], [W, 3, .5, -1.5], [W, 4.5, .5, 0], [W, 4.5, .5, 3], [W, 3, .5, 4.5], [W, 0, .5, 4.5], [W, -1.5, .5, 3], [W, -1.5, .5, 0, '?'],
    [F, 0, 3.5, 0, '?'], [F, 3, 3.5, 0], [F, 3, 3.5, 3], [F, 0, 3.5, 3], [W, 1.5, 3.5, 0, '?'], [W, 0, 3.5, 1.5], [F, 0, 6.5, 0, '?']])],
];

const pick = Number(process.argv[2]);
CHECKS.forEach(([title, build], n) => {
  if (pick && pick !== n + 1) return;
  const [parts, found, made] = build(), at = [found].flat(), v = stability(parts), read = READ[n + 1] && [READ[n + 1]].flat();
  console.log(`${n + 1}. ${title}`);
  at.forEach((i, k) => {
    const same = !read || (read[k] === 'falls' ? v[i] < COLLAPSE : v[i] >= COLLAPSE && Math.round(v[i] * 100) === read[k]);
    console.log(`     ${PIECES[parts[i].type].name} at ${parts[i].pos.join(', ')}: ${(v[i] * 100).toFixed(2)}%${read ? `, the game ${read[k]}${read[k] === 'falls' ? '' : '%'} ${same ? 'ok' : 'DIFFERENT'}` : ''}`);
    if (!same) process.exitCode = 1;
  });
  for (const b of problems(parts, v)) console.log(`     problem: ${b.text}`);
  if (!pick) return;
  const model = { title: 'Stability check', summary: `Check ${n + 1} of ${CHECKS.length}: ${title.toLowerCase()}. Copy this in the game and read what is shown in orange with the hammer.`, highlight: at, parts, steps: made ?? [...parts.map(add => ({ add })), ...at.map(i => ({ read: parts[i] }))] };
  const file = new URL('../models/stability-check.json', import.meta.url);
  fs.writeFileSync(file, `{\n"title": ${JSON.stringify(model.title)},\n"summary": ${JSON.stringify(model.summary)},\n"highlight": ${JSON.stringify(model.highlight)},\n"parts": [\n${parts.map(p => JSON.stringify(p)).join(',\n')}\n],\n"steps": [\n${model.steps.map(x => JSON.stringify(x)).join(',\n')}\n]}\n`);
});
