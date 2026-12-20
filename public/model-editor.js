// The model editor and the viewer for uploaded files.
import * as THREE from 'three';
import { TransformControls } from '/vendor/three/controls/TransformControls.js';
import { GRADES, PIECES, FOUNDATION_TOP, SLAB, COLLAPSE, attached, blocker, candidates, costOf, data, materials, problems, settle, stability, stranded, turned } from '/model-snap.js';
import { plan, hammerMenu } from '/model-assets.js';
import { openWheel } from '/wheel.js';
import { openWalk } from '/first-person.js';
import { numbers, openPlayer, placeOf, stepsOf } from '/model-player.js';
import { Stage, buildModel, buildPart, exportGlb, frontLayer, gameModels, freeObject, loadFile, storeys, thumbnail, visibleAt } from '/model-stage.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round = n => Math.round(n * 1000) / 1000 + 0;
const clone = x => JSON.parse(JSON.stringify(x));
const keyOf = m => JSON.stringify([m.title, m.summary || '', m.parts]);
const kindOf = p => PIECES[p?.type]?.kind;
const isFree = p => ['item', 'shape'].includes(kindOf(p));
const GROUPS = [
  ['Doors and bars', ['door']], // everything else in a base comes from the building plan's wheel
  ['Deployables', ['item']],
  ['Shapes', ['shape']],
];
const ITEMS = { wood: 'Wood', stones: 'Stones', 'metal.fragments': 'Metal fragments', 'metal.refined': 'High quality metal', cloth: 'Cloth', gears: 'Gears', scrap: 'Scrap', lowgradefuel: 'Low grade fuel', 'ladder.wooden.wall': 'Wooden ladder' };
const percent = v => `${Math.round(v * 100)}%`;
// red at collapse, through amber, to green at full stability
const stableColor = v => `#${new THREE.Color().setHSL(Math.min(1, Math.max(0, v)) * .33, .6, .42).getHexString()}`;
// what the building plan can place; the game's own list when it is available
const BUILDING = Object.keys(PIECES).filter(t => ['plate', 'wall', 'roof', 'stairs'].includes(PIECES[t].kind));
const PLAN = plan.length ? plan : BUILDING.map(type => ({ type, name: PIECES[type].name }));
const priced = list => list.map(([i, n]) => `${n.toLocaleString()} x ${ITEMS[i] ?? i}`);
const HINTS = {
  hammer: 'Click a piece to select it, Shift-click to select several, right-click for upgrades. R removes the piece under the pointer, E turns what is selected. Drag or WASD to move, right-drag to look around, scroll to zoom.',
};
function hintFor(tool) {
  if (HINTS[tool]) return HINTS[tool];
  const piece = PIECES[tool], k = piece.kind;
  if (k === 'item' || k === 'shape') return 'Click a surface to place it. R turns it, Shift turns off the grid, Esc puts it away.';
  const needs = (k === 'plate' && !piece.base) || k === 'roof' ? 'Needs a wall to attach to. '
    : k === 'wall' ? 'Needs a foundation or floor. ' : k === 'stairs' ? 'Needs a square foundation or floor, and an open floor above to walk out. '
    : k === 'door' ? `Needs a ${PIECES[piece.host].name.toLowerCase()}. ` : '';
  return `${needs}Point at an open spot and click. ${k === 'plate' ? '' : `R ${k === 'wall' || (k === 'door' && piece.host !== 'wall.window' && !piece.sides) ? 'swaps its hard and soft sides' : 'turns it'}, `}Esc puts it away.${BUILDING.includes(tool) ? ' Hold right-click for the building wheel and left-click a piece in it.' : ''}`;
}

/**
 * el: container. model: { id?, title, summary, parts }. api(url, body): posts JSON.
 * onLabel(text): tells the chat what is on screen. onSaved({ id, first }): after a save. onDeleted(): after a delete.
 */
export function mountEditor(el, model, { fresh, api, onLabel, onSaved, onDeleted }) {
  let id = model.id ?? null;
  let saved = keyOf(model); // what is on disk, to tell whether there is anything to save
  let doc = { title: model.title, summary: model.summary || '', parts: clone(model.parts) };
  let tool = 'hammer', grade = 'stone', turns = 0, cut = 0, soft = false, look = 'game', xray = false, selected = -1, group = [], color = '#b0623f'; // group: two or more selected pieces, and then selected is -1
  let undo = [], redo = [], spots = null, ghost = null, ghostPart = null, disk = null, busy = false, stable = [], faults = [], lastPiece = 'foundation', wheel = null, pointer = null, lastKey = '';

  // Unsaved work is kept in the browser, so leaving the page never loses it.
  const draftKey = () => `model-draft:${id ?? 'new'}`;
  const store = fn => { try { return fn(localStorage); } catch { return null; } }; // storage can be full or blocked
  // "New model" always starts empty. Work that was never saved is set aside, and can be brought back.
  const ASIDE = 'model-drafts-aside', aside = () => store(s => JSON.parse(s.getItem(ASIDE))) ?? [];
  const setAside = () => store(s => {
    const key = 'model-draft:new', old = JSON.parse(s.getItem(key));
    if (old?.parts?.length) s.setItem(ASIDE, JSON.stringify([...aside(), old].slice(-20)));
    s.removeItem(key);
  });
  if (!id && fresh) setAside();
  const draft = store(s => JSON.parse(s.getItem(draftKey())));
  if (draft && Array.isArray(draft.parts) && keyOf(draft) !== saved) {
    doc = { title: draft.title, summary: draft.summary || '', parts: draft.parts };
    if (id && draft.base !== saved) disk = clone(model);
  }

  el.innerHTML = `<div class="studio">
    <div class="studio-bar">
      <a href="#models">All models</a>
      <input id="m-title" aria-label="Model name" maxlength="120">
      <span class="note" id="m-state" role="status"></span>
      <span class="spacer"></span>
      <button type="button" class="ask" data-do="undo">Undo</button><button type="button" class="ask" data-do="redo">Redo</button>
      <button type="button" class="ask" data-do="export">Export .glb</button>
      <button type="button" class="ask" data-do="trash">Delete</button>
      <button type="button" class="primary" data-do="save">Save</button>
    </div>
    <p class="studio-note" id="m-note" role="alert" hidden></p>
    <div class="palette" role="toolbar" aria-label="Tools">
      <div class="tools main-tools">
        <button type="button" data-tool="hammer" title="Hammer: select, upgrade, turn and remove" aria-label="Hammer"><img src="/icons/hammer.png" alt=""></button>
        <button type="button" data-do="plan" title="Building plan: hold right-click in the view for the wheel" aria-label="Building plan"><img src="/icons/building.planner.png" alt=""></button></div>
      <label class="field">Grade for building<select id="m-grade">${Object.entries(GRADES).map(([k, g]) => `<option value="${k}">${g.name}</option>`).join('')}</select></label>
      ${GROUPS.map(([name, kinds, note]) => `<h3>${name}</h3>${note ? `<p class="note">${note}</p>` : ''}<div class="tools">${
        Object.entries(PIECES).filter(([, p]) => kinds.includes(p.kind)).map(([t, p]) =>
          `<button type="button" data-tool="${t}">${p.icon ? `<img src="/icons/${p.icon}.png" alt="">` : ''}${p.name}</button>`).join('')}</div>`).join('')}
    </div>
    <div class="stage" id="m-stage">
      <div class="numbers" id="m-numbers" aria-hidden="true"></div>
      <div class="stage-view">
        <label>Show <select id="m-cut"></select></label>
        <label>Look <select id="m-look">${gameModels ? '<option value="game">Game models</option>' : ''}<option value="plain">Simple shapes</option><option value="stability">Stability</option></select></label>
        <label title="See through the walls nearest to you (X)"><input type="checkbox" id="m-xray"> X-ray</label>
        ${gameModels ? '<label title="The game\'s own collision shapes (C). Orange stops everything, blue only people walking, purple only building">Collision <select id="m-hits"><option value="0">Off</option><option value="1">Over models</option><option value="2">Only</option></select></label>' : ''}
        <label><input type="checkbox" id="m-soft"> Soft sides in red</label>
        <label title="The order the pieces were placed in"><input type="checkbox" id="m-order"> Build order</label>
        <button type="button" class="round" data-do="walk" title="First person: walk around the build" aria-label="First person"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7.5" r="4"/><path d="M4 21c0-4.6 3.4-7.5 8-7.5s8 2.9 8 7.5z"/></svg></button>
        <button type="button" class="ask" data-do="steps">Step by step</button>
        <button type="button" class="ask" data-do="fit">Fit view</button>
      </div>
      <p class="stage-hint" id="m-hint"></p>
    </div>
    <div class="inspector" id="m-inspect"></div>
  </div>`;
  const $ = s => el.querySelector(s);
  const stage = new Stage($('#m-stage'));
  const canvas = stage.renderer.domElement;
  canvas.setAttribute('aria-label', '3D view');
  const grid = new THREE.GridHelper(60, 60, '#55564e', '#33342f');
  grid.position.y = -.002;
  const gizmo = new TransformControls(stage.camera, canvas);
  gizmo.setSize(.8);
  gizmo.setTranslationSnap(.05);
  gizmo.setRotationSnap(Math.PI / 36);
  stage.scene.add(grid, gizmo.getHelper());
  const ray = new THREE.Raycaster();

  const picked = () => group.length ? group : selected >= 0 ? [selected] : [];
  // Pieces the model file asks about. Kept by place, so they survive edits around them.
  const askedIn = m => new Set((m.highlight ?? []).filter(i => m.parts[i]).map(i => placeOf(m.parts[i])));
  let asked = askedIn(model);
  const lookOf = i => picked().includes(i) ? 'selected' : asked.has(placeOf(doc.parts[i])) ? 'asked' : '';
  let order = false, player = null, steps = model.steps; // order: numbers over the pieces
  const tags = numbers($('#m-numbers'), stage);
  stage.afterDraw = tags.draw;
  const number = () => tags.set(!order ? [] : objects.flatMap((object, i) => object ? [{ object, text: i + 1, look: lookOf(i), low: !!PIECES[doc.parts[i].type].base }] : []));
  /** Plays the steps of a model file while it is unchanged, and otherwise the parts in the order they were placed. */
  function playSteps() {
    if (player) return player.close();
    if (!doc.parts.length && !steps?.length) return;
    if (tool !== 'hammer' || picked().length) setTool('hammer');
    player = openPlayer($('#m-stage'), stage, tags, {
      steps: stepsOf({ parts: doc.parts, steps: changed() ? null : steps }), asked,
      options: () => ({ order, soft, plain: look !== 'game' }), onStep: () => player && inspector(),
      onClose: () => { player = null; if (!stage.dead) refresh(); },
    });
    inspector();
  }
  let walker = null, hits = 0; // hits: the collision shapes, 1 over the models and 2 instead of them
  function cycleHits() {
    if (!gameModels) return 0;
    hits = (hits + 1) % 3;
    $('#m-hits').value = hits;
    refresh();
    return hits;
  }
  /** X-ray on foot: every wall, door, floor and roof is see-through, so what is inside shows from anywhere. */
  const seeThrough = p => xray && !!walker && ['wall', 'door', 'roof', 'plate'].includes(kindOf(p)) && !PIECES[p.type].base;
  const nameOf = p => `${GRADES[p.grade] ? `${GRADES[p.grade].name} ` : ''}${PIECES[p.type].name.toLowerCase()}`;
  // what the hammer and the building plan do in first person; like the game, new pieces are twig unless another grade was chosen
  const onFoot = {
    spots(type, turns) { // a foundation at another height than the rest is possible, but seldom what is wanted
      const heights = doc.parts.filter(p => PIECES[p.type]?.base).map(p => p.pos[1]);
      return candidates(type, doc.parts, turns, true).filter(c => visibleAt(c, cut)).map(c => PIECES[type].base && !heights.includes(c.pos[1]) ? { ...c, rare: true } : c);
    },
    blocked: part => { const o = blocker(part, doc.parts); return !o ? '' : PIECES[part.type].base && PIECES[o.type].base ? 'Too close to another foundation' : `The ${PIECES[o.type].name.toLowerCase()} is in the way`; },
    draw: (part, as, open) => buildPart(part, { parts: doc.parts, hits, soft, plain: look !== 'game', look: as || (seeThrough(part) ? 'ghost-xray' : ''), open }),
    hits: cycleHits,
    xray() { xray = $('#m-xray').checked = !xray; refresh(); return xray; },
    swing(part, open) { if (open) part.open = true; else delete part.open; status(); }, // saved with the build, but not a step to undo
    place: part => collapsing(() => doc.parts.push(clone(part))),
    plan: (type, grade, choose) => planItems(type, () => grade, choose),
    remove: part => removeParts([doc.parts.indexOf(part)]),
    name: () => doc.title === 'Untitled model' ? '' : doc.title,
    save: saveAs, list: builds, load, discard, picture,
    hammer: part => hammerItems([doc.parts.indexOf(part)]),
    health: part => ({ stable: stable[doc.parts.indexOf(part)], health: data.pieces[part.type]?.health?.[part.grade] ?? (GRADES[part.grade] && PIECES[part.type].grades ? data.grades[part.grade] : data.items[part.type])?.health }),
    about: part => { const s = stable[doc.parts.indexOf(part)]; return `${nameOf(part)}${s == null ? '' : `, ${percent(s)} stability`}`; },
  };
  const KEPT = 'walk-resume'; // where you stood when the page was refreshed in first person
  function walk(from) {
    setTool('hammer'); // also ends the step player and drops the selection
    if (xray) { xray = $('#m-xray').checked = false; refresh(); }
    grid.visible = false;
    walker = openWalk(stage, $('#m-stage'), { pieces: () => objects.flatMap((object, i) => object ? [{ object, part: doc.parts[i] }] : []), build: onFoot, from, onLeave: at => { try { sessionStorage.setItem(KEPT, JSON.stringify({ ...at, hash: location.hash })); } catch { /* starts over instead */ } }, onClose: () => { walker = null; xray = $('#m-xray').checked = false; grid.visible = true; if (!stage.dead) refresh(); } });
  }
  function pickOut(list) { group = list.length > 1 ? list : []; selected = list.length === 1 ? list[0] : -1; }

  // ---------- drawing ----------
  let objects = []; // objects[i] draws doc.parts[i]; null when hidden or unknown
  const drawOptions = (p, i) => ({ parts: doc.parts, hits, soft, plain: look !== 'game', tint: look === 'stability' ? (stable[i] == null ? '#6b6c66' : stableColor(stable[i])) : undefined });
  function rebuild() {
    stable = stability(doc.parts);
    faults = problems(doc.parts, stable);
    gizmo.detach();
    stage.content.clear();
    objects = doc.parts.map((p, i) => {
      if (!visibleAt(p, cut)) return null;
      const o = buildPart(p, { ...drawOptions(p, i), look: seeThrough(p) ? 'ghost-xray' : lookOf(i) });
      if (o) { o.userData.index = i; stage.content.add(o); }
      return o;
    });
    const p = doc.parts[selected];
    if (p && objects[selected] && isFree(p)) {
      if (gizmo.mode === 'scale' && kindOf(p) !== 'shape') gizmo.setMode('translate');
      gizmo.showX = gizmo.showZ = !(kindOf(p) === 'item' && gizmo.mode === 'rotate'); // deployables only turn
      gizmo.attach(objects[selected]);
    }
    number();
    front = new Set();
    findFront = xray && !walker ? frontLayer(doc.parts, i => !!objects[i]) : null;
    if (findFront) updateFront();
    spots = null;
    lastKey = '';
    stage.relight();
    moveGhost();
    stage.redraw();
  }
  // X-ray: the layer nearest the camera turns see-through, and is worked out again as the view turns
  let findFront = null, front = new Set(), frontTimer;
  function updateFront() {
    frontTimer = undefined;
    if (stage.dead) return;
    const now = findFront ? findFront(stage.camera.position) : new Set();
    for (const i of new Set([...front, ...now])) {
      if (picked().includes(i) || !objects[i] || front.has(i) === now.has(i)) continue;
      objects[i].removeFromParent();
      objects[i] = buildPart(doc.parts[i], { ...drawOptions(doc.parts[i], i), look: now.has(i) ? 'ghost-xray' : lookOf(i) });
      objects[i].userData.index = i;
      stage.content.add(objects[i]);
    }
    front = now;
    stage.redraw();
  }
  stage.orbit.addEventListener('change', () => { lastKey = ''; if (pointer && !ghostTimer) ghostTimer = setTimeout(() => { ghostTimer = 0; if (!stage.dead) moveGhost(); }, 60); });
  let ghostTimer = 0; // the view slid under a still pointer
  stage.orbit.addEventListener('change', () => { if (findFront) frontTimer ??= setTimeout(updateFront, 100); });
  function refresh() { rebuild(); panels(); player?.redraw(); walker?.reload(); }

  const changed = () => !id || keyOf(doc) !== saved;
  function status() {
    const dirty = changed(), sel = doc.parts[selected];
    $('#m-state').textContent = busy ? 'Saving' : dirty ? 'Not saved' : 'Saved';
    $('[data-do=save]').disabled = busy || !dirty;
    onLabel(`Model: ${doc.title || 'unnamed'} (${id ? `models/${id}.json` : 'never saved'}${id && dirty ? ', has unsaved changes' : ''}), ${doc.parts.length} parts${
      sel ? `, selected ${PIECES[sel.type]?.name ?? sel.type} at ${sel.pos.join(', ')}` : group.length ? `, ${group.length} pieces selected` : ''}`);
    store(s => dirty && (id || doc.parts.length) ? s.setItem(draftKey(), JSON.stringify({ ...doc, base: saved })) : s.removeItem(draftKey()));
  }
  function panels() {
    if ($('#m-title').value !== doc.title) $('#m-title').value = doc.title;
    $('[data-do=undo]').disabled = !undo.length;
    $('[data-do=redo]').disabled = !redo.length;
    $('[data-do=export]').disabled = !doc.parts.length;
    $('[data-do=trash]').textContent = id ? 'Delete' : 'Discard';
    el.querySelectorAll('[data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === tool));
    $('[data-do=plan]').setAttribute('aria-pressed', BUILDING.includes(tool));
    $('#m-grade').value = grade;
    const n = storeys(doc.parts);
    $('#m-cut').innerHTML = `<option value="0">Everything</option>${Array.from({ length: n }, (_, i) =>
      `<option value="${i + 1}">${i ? `Up to floor ${i + 1}` : 'Ground floor only'}</option>`).join('')}`;
    $('#m-cut').value = Math.min(cut, n);
    hint();
    inspector();
    status();
  }
  function hint() {
    let text = hintFor(tool);
    if (ghostPart) {
      const block = blocker(ghostPart, doc.parts), v = block ? null : stability([...doc.parts, ghostPart]).at(-1);
      if (block && PIECES[ghostPart.type].base && PIECES[block.type].base) text = 'Too close to another foundation.';
      else if (block) text = `Blocked by the ${PIECES[block.type].name.toLowerCase()}.`;
      else if (v !== null) text = v < COLLAPSE ? 'Too little support here: it would collapse.' : `${percent(v)} stable here. ${text}`;
    }
    if (xray && !PIECES[tool]) text += ' X-ray is on, so clicks go through the see-through pieces.';
    $('#m-hint').textContent = BUILDING.includes(tool) ? `${PIECES[tool].name}: ${text}` : text;
  }
  const num = (name, label, v, step) => `<label class="field">${label}<input type="number" data-num="${name}" step="${step}" value="${round(v)}"></label>`;
  function inspector() {
    const box = $('#m-inspect'), p = doc.parts[selected], piece = PIECES[p?.type];
    if (player) {
      box.innerHTML = `<h3>Steps</h3><ol class="steps">${player.list().map((t, i) => `<li><button type="button" data-step="${i + 1}" ${i + 1 === player.at ? 'aria-current="step"' : ''}>${esc(t)}</button></li>`).join('')}</ol>`;
      box.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const tally = parts => {
      const count = new Map();
      for (const q of parts) {
        const name = `${q.grade ? `${GRADES[q.grade]?.name ?? q.grade} ` : ''}${PIECES[q.type]?.name ?? `unknown piece "${q.type}"`}`;
        count.set(name, (count.get(name) || 0) + 1);
      }
      return `<dl class="count">${[...count].sort((a, b) => b[1] - a[1]).map(([n, c]) =>
        `<dt>${esc(n[0].toUpperCase() + n.slice(1).toLowerCase())}</dt><dd>${c}</dd>`).join('')}</dl>`;
    };
    if (group.length) {
      const held = group.map(i => stable[i]).filter(v => v != null), grades = new Set(group.filter(i => Object.keys(GRADES).some(g => canBe(i, g))).map(i => doc.parts[i].grade));
      const offer = Object.keys(GRADES).filter(g => group.some(i => canBe(i, g)));
      box.innerHTML = `<h3>${group.length} pieces selected</h3>${tally(group.map(i => doc.parts[i]))}
        ${held.length ? `<p>Weakest stability: ${percent(Math.min(...held))}</p>` : ''}
        ${offer.length ? `<label class="field">Grade<select data-set="grade">${grades.size > 1 ? '<option value="" selected disabled>Mixed</option>' : ''}${offer.map(g =>
          `<option value="${g}" ${grades.size === 1 && grades.has(g) ? 'selected' : ''}>${GRADES[g].name}</option>`).join('')}</select></label>` : ''}
        <div class="stack"><button type="button" class="ask" data-do="turn">Turn each (E)</button>
        <button type="button" class="ask" data-do="remove">Remove all (Delete)</button></div>`;
      return;
    }
    if (!piece) {
      const cost = materials(doc.parts), wanted = doc.parts.flatMap((q, i) => asked.has(placeOf(q)) ? [i] : []);
      box.innerHTML = `${wanted.length ? `<h3 class="asked">Claude asks about</h3>${wanted.map(i => `<p>${order ? `Number ${i + 1}: ` : ''}${esc(PIECES[doc.parts[i].type]?.name)}, shown in orange.${stable[i] == null ? '' : ` The editor says ${percent(stable[i])}.`}</p>`).join('')}` : ''}
        ${faults.length ? `<h3>Problems</h3><div class="stack faults">${faults.slice(0, 12).map(f => `<button type="button" class="ask" data-pick="${f.index}">${esc(f.text)}</button>`).join('')}${faults.length > 12 ? `<p class="note">and ${faults.length - 12} more</p>` : ''}</div>` : ''}
        ${cost.length ? `<h3>Materials</h3><dl class="cost">${cost.map(([i, n]) => `<dt>${esc(ITEMS[i] ?? i)}</dt><dd>${n.toLocaleString()}</dd>`).join('')}</dl>
        <p class="note">Placing as twig, upgrading once, and crafting doors and deployables. Upkeep is not included.</p>` : ''}
        <h3>Parts</h3>${doc.parts.length ? tally(doc.parts) : '<p class="note">Nothing here yet. Take the building plan and click the ground to place a foundation.</p>'}
        <label class="field">Description<textarea id="m-summary" rows="4" maxlength="500">${esc(doc.summary)}</textarea></label>`;
      return;
    }
    const rot = Array.isArray(p.rot) ? p.rot : [0, p.rot || 0, 0], shape = piece.kind === 'shape';
    const v = stable[selected];
    box.innerHTML = `<h3>${esc(piece.name)}</h3>
      ${faults.filter(f => f.index === selected).map(f => `<p class="error">${esc(f.text)}</p>`).join('')}
      ${v != null ? `<p>Stability: ${percent(v)}</p>` : ''}
      ${piece.grades?.length > 1 ? `<label class="field">Grade<select data-set="grade">${piece.grades.map(g => `<option value="${g}" ${g === p.grade ? 'selected' : ''}>${GRADES[g].name}</option>`).join('')}</select></label>` : ''}
      ${isFree(p) ? `<div class="tools">${[['translate', 'Move'], ['rotate', 'Rotate'], ...(shape ? [['scale', 'Resize']] : [])].map(([m, n]) =>
          `<button type="button" data-mode="${m}" aria-pressed="${gizmo.mode === m}">${n}</button>`).join('')}</div>
        <div class="three">${['X', 'Y', 'Z'].map((a, i) => num(`pos.${i}`, a, p.pos[i], .1)).join('')}</div>
        <div class="three">${shape ? ['Tilt X', 'Turn Y', 'Tilt Z'].map((a, i) => num(`rot.${i}`, a, rot[i], 5)).join('') : num('rot.1', 'Turn', rot[1], 5)}</div>` : ''}
      ${shape ? `<div class="three">${['Width', 'Height', 'Depth'].map((a, i) => num(`size.${i}`, a, (p.size || [1, 1, 1])[i], .1)).join('')}</div>
        <label class="field">Colour<input type="color" data-set="color" value="${esc(p.color || '#b0623f')}"></label>` : ''}
      <div class="stack">${turned(p, doc.parts).why?.startsWith('The game') ? '' : `<button type="button" class="ask" data-do="turn">${['wall', 'door'].includes(kindOf(p)) && !PIECES[p.type].sides ? 'Flip sides' : 'Turn'} (E)</button>`}
      ${isFree(p) ? '<button type="button" class="ask" data-do="copy">Duplicate</button>' : ''}
      <button type="button" class="ask" data-do="remove">Remove</button></div>`;
  }

  // ---------- changes ----------
  function change(fn) {
    player?.close();
    const before = JSON.stringify(doc.parts);
    fn();
    if (JSON.stringify(doc.parts) !== before) {
      undo.push(before);
      if (undo.length > 200) undo.shift();
      redo = [];
    }
    refresh();
  }
  function step(from, to) {
    player?.close();
    if (!from.length) return;
    to.push(JSON.stringify(doc.parts));
    const spot = p => JSON.stringify([p.type, p.pos, p.rot]), doors = new Map(doc.parts.filter(p => kindOf(p) === 'door').map(p => [spot(p), p.open]));
    doc.parts = JSON.parse(from.pop());
    for (const p of doc.parts) if (doors.has(spot(p))) { if (doors.get(spot(p))) p.open = true; else delete p.open; } // doors stay as you left them
    pickOut([]);
    refresh();
  }
  const wholeOf = part => attached(part, doc.parts).map(p => doc.parts.indexOf(p));
  const removeParts = list => collapsing(() => { doc.parts = doc.parts.filter((_, i) => !list.includes(i)); pickOut([]); });
  /** A change that, on foot, also brings down whatever it leaves without support. Both are one step to undo. */
  function collapsing(fn) {
    let fallen = [];
    const before = doc.parts.slice();
    change(() => { fn(); if (walker) ({ left: doc.parts, fallen } = settle(doc.parts, before)); else doc.parts = doc.parts.filter(p => !stranded(p, doc.parts, before)); });
    walker?.drop(fallen);
  }
  function setTool(t) { walker?.close(); player?.close(); wheel?.close(); if (BUILDING.includes(t)) lastPiece = t; tool = t; turns = 0; pickOut([]); clearGhost(); refresh(); }
  function gradeFor(type) {
    const g = PIECES[type].grades;
    return !g ? undefined : g.includes(grade) ? grade : 'metal';
  }

  // ---------- placing ----------
  function clearGhost() { ghost?.removeFromParent(); ghost = ghostPart = null; lastKey = ''; }
  function aim(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height, free: e.shiftKey };
  }
  function cast(at) {
    ray.setFromCamera(new THREE.Vector2(at.x / at.w * 2 - 1, 1 - at.y / at.h * 2), stage.camera);
    // with X-ray on, the pointer reaches past the see-through layer too
    const hit = ray.intersectObjects(stage.content.children.filter(o => !front.has(o.userData.index)), true).find(h => h.object.isMesh);
    if (hit) {
      let o = hit.object;
      while (o.userData.index === undefined) o = o.parent;
      return { index: o.userData.index, point: hit.point };
    }
    const point = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
    return point && point.length() < 200 ? { index: -1, point } : null;
  }
  function target(at) {
    const piece = PIECES[tool];
    if (isFree({ type: tool })) {
      const hit = cast(at);
      if (!hit) return null;
      const grid = piece.kind === 'shape' ? 4 : 20, s = v => at.free ? round(v) : Math.round(v * grid) / grid;
      // real floors are uneven, so things stand on the level the game uses
      const under = doc.parts[hit.index], top = under && kindOf(under) === 'plate' ? under.pos[1] + SLAB : Infinity;
      const y = Math.abs(hit.point.y - top) < .12 ? top : hit.point.y;
      const part = { type: tool, pos: [s(hit.point.x), round(y), s(hit.point.z)], rot: turns * 15 % 360 };
      return piece.kind === 'shape' ? { ...part, size: [1, 1, 1], color } : part;
    }
    // Snap to the free spot that looks closest to the pointer; spots nearer the camera win ties.
    spots ??= candidates(tool, doc.parts, turns).filter(c => visibleAt(c, cut));
    const v = new THREE.Vector3(), reach = Math.max(110, at.h * .2);
    let best = null, bestScore = Infinity;
    for (const c of spots) {
      v.set(c.pos[0], c.pos[1] + (piece.height || 0) / 2, c.pos[2]);
      // raised foundations are offered too, but level ones are what people usually want
      const depth = v.distanceTo(stage.camera.position) + (piece.base && c.pos[1] !== FOUNDATION_TOP ? 45 : 0);
      v.project(stage.camera);
      const away = Math.hypot((v.x + 1) / 2 * at.w - at.x, (1 - v.y) / 2 * at.h - at.y);
      if (v.z < 1 && away < reach && away + depth * 2 < bestScore) { bestScore = away + depth * 2; best = c; }
    }
    if (best) return { ...best, grade: gradeFor(tool) };
    const hit = piece.base && cast(at);
    if (!hit || hit.index >= 0) return null;
    const pos = [Math.round(hit.point.x * 2) / 2, FOUNDATION_TOP, Math.round(hit.point.z * 2) / 2];
    return { type: tool, pos, rot: turns * 15 % 360, grade: gradeFor(tool) };
  }
  function moveGhost() {
    if (!PIECES[tool] || !pointer) return clearGhost();
    const part = target(pointer), key = JSON.stringify(part);
    if (key === lastKey) return;
    clearGhost();
    if (part) {
      ghostPart = part;
      ghost = buildPart(part, { parts: doc.parts, soft, plain: look !== 'game', look: blocker(part, doc.parts) ? 'ghost-blocked' : 'ghost' });
      stage.scene.add(ghost);
    }
    hint();
    lastKey = key;
    stage.redraw();
  }
  function click(at) {
    if (player) return;
    if (PIECES[tool]) {
      pointer = at;
      moveGhost();
      const part = ghostPart;
      if (part && !blocker(part, doc.parts)) change(() => doc.parts.push(clone(part)));
      return;
    }
    const i = cast(at)?.index ?? -1, now = picked();
    if (!at.free) pickOut(i < 0 ? [] : [i]);
    else if (i >= 0) pickOut(now.includes(i) ? now.filter(n => n !== i) : [...now, i]); // Shift adds and takes away
    refresh();
  }

  // ---------- round menus ----------
  const wheelAt = (at, name, items) => {
    wheel?.close();
    pointer = null;
    clearGhost();
    stage.redraw();
    wheel = openWheel($('#m-stage'), { ...at, name, items, onClose: () => { wheel = null; } });
  };
  const planItems = (current, gradeOf, choose) => PLAN.map(p => {
    const known = PIECES[p.type];
    return { label: p.name, text: p.text, icon: p.icon, on: p.type === current, off: known ? '' : 'Not in this editor yet',
      cost: known && priced(costOf({ type: p.type, grade: gradeOf(p.type) })), run: () => choose(p.type) };
  });
  const planWheel = at => wheelAt(at, 'Building plan', planItems(tool, gradeFor, setTool));
  // ---------- changing one or several pieces ----------
  const canBe = (i, g) => { const grades = PIECES[doc.parts[i].type]?.grades ?? []; return grades.length > 1 && grades.includes(g); };
  const regrade = (list, g) => change(() => { for (const i of list) if (canBe(i, g)) doc.parts[i].grade = g; });
  /** Turns every piece that can turn. Returns the reason when none can. */
  function turnAll(list) {
    let why = '', any = false;
    change(() => { for (const i of list) { const t = turned(doc.parts[i], doc.parts); if (t.why) why = t.why; else { doc.parts[i] = t.part; any = true; } } });
    return any ? '' : why;
  }
  function upgradeCost(list, g) {
    const sum = new Map();
    for (const i of list) {
      const p = doc.parts[i];
      // a placed piece has had its twig cost paid already
      if (canBe(i, g) && p.grade !== g) for (const [item, n] of costOf({ ...p, grade: g }).slice(kindOf(p) === 'door' ? 0 : 1)) sum.set(item, (sum.get(item) || 0) + n);
    }
    return priced([...sum]);
  }
  function hammerWheel(at) {
    const i = cast(at)?.index ?? -1;
    if (!PIECES[doc.parts[i]?.type]) return;
    // on a selected piece the menu is for the whole selection
    const list = group.includes(i) ? group : [i];
    wheelAt(at, list.length > 1 ? `${list.length} pieces` : PIECES[doc.parts[i].type].name, hammerItems(list));
  }
  /** With Ctrl: everything attached as well, up or down to the same grade. Doors cannot be upgraded in the game, so those only count when pointed at. */
  function upgradeAll(list, g) {
    const all = [...new Set([...list, ...list.flatMap(n => wholeOf(doc.parts[n])).filter(n => kindOf(doc.parts[n]) !== 'door')])].filter(n => canBe(n, g) && doc.parts[n].grade !== g);
    return { off: all.length ? '' : 'Everything attached is this grade already', text: `Change ${all.length === 1 ? '1 piece' : `all ${all.length} pieces`} of this build to this grade`, cost: upgradeCost(all, g), run: () => regrade(all, g) };
  }
  function hammerItems(list) {
    const many = list.length > 1, stuck = list.map(n => turned(doc.parts[n], doc.parts).why);
    return [
      ...Object.keys(GRADES).filter(g => g !== 'twig' && list.some(n => canBe(n, g))).map(g => ({
        label: hammerMenu[g]?.name ?? `Upgrade to ${GRADES[g].name}`, text: hammerMenu[g]?.text, icon: hammerMenu[g]?.icon,
        off: list.some(n => canBe(n, g) && doc.parts[n].grade !== g) ? '' : 'Already this grade', cost: upgradeCost(list, g), run: () => regrade(list, g), whole: () => upgradeAll(list, g) })),
      { label: 'Rotate', text: many ? 'Turn each piece the way the game does' : 'Turn it the way the game does', icon: hammerMenu.rotate?.icon, off: stuck.every(Boolean) ? stuck[0] : '', run: () => turnAll(list) },
      { label: 'Demolish', text: many ? `Remove all ${list.length} from the model` : 'Remove it from the model', icon: hammerMenu.demolish?.icon, run: () => removeParts(list) },
    ];
  }
  const menuFor = (at, held) => {
    if (player) return;
    if (BUILDING.includes(tool)) planWheel({ ...at, held });
    else if (tool === 'hammer') hammerWheel({ ...at, held });
  };
  let down = null, pressed = null;
  // With the building plan, right-click belongs to the wheel, so this runs before the view controls can turn the view.
  // Otherwise a right-drag turns the view, and a right-click that stays put opens the hammer's wheel.
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 2) return;
    pressed = [e.clientX, e.clientY];
    if (!BUILDING.includes(tool)) return;
    e.stopImmediatePropagation();
    menuFor(aim(e), true);
  }, true);
  canvas.addEventListener('pointerup', e => {
    if (e.button === 2 && pressed && tool === 'hammer' && Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) < 5) menuFor(aim(e), false);
  });
  $('#m-stage').addEventListener('contextmenu', e => {
    e.preventDefault();
    if (!pressed && e.target === canvas) { down = null; menuFor(aim(e), false); } // a long press on a touch screen
    pressed = null;
  });
  canvas.addEventListener('pointerdown', e => { down = e.button === 0 && !gizmo.axis ? { x: e.clientX, y: e.clientY } : null; });
  canvas.addEventListener('pointermove', e => { pointer = aim(e); if (!e.buttons) moveGhost(); });
  canvas.addEventListener('pointerleave', () => { pointer = null; clearGhost(); hint(); stage.redraw(); });
  canvas.addEventListener('pointerup', e => {
    const d = down;
    down = null;
    if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) click(aim(e));
  });

  // ---------- gizmo: the object moves live, the part is written once the drag ends ----------
  gizmo.addEventListener('change', () => stage.redraw());
  gizmo.addEventListener('dragging-changed', e => {
    stage.orbit.enabled = !e.value;
    const o = objects[selected];
    if (e.value || !o) return;
    change(() => {
      const p = doc.parts[selected];
      if (gizmo.mode !== 'rotate') p.pos = o.position.toArray().map(round);
      if (gizmo.mode === 'scale') p.size = (p.size || [1, 1, 1]).map((s, i) => Math.max(.05, round(Math.abs(s * o.scale.getComponent(i)))));
      if (gizmo.mode === 'rotate') {
        const deg = [o.rotation.x, o.rotation.y, o.rotation.z].map(r => round(r * 180 / Math.PI));
        // a pure turn past 90 degrees comes back as 180, y, 180
        p.rot = kindOf(p) === 'shape' ? deg : Math.abs(deg[0]) > 90 ? round(180 - deg[1]) : deg[1];
      }
    });
  });

  // ---------- saving ----------
  function say(html) { $('#m-note').innerHTML = html; $('#m-note').hidden = !html; }
  const showDisk = () => say(disk ? 'This model was changed outside the editor. Saving will replace that version. <button type="button" class="ask" data-do="load">Load the other version</button>' : '');
  async function save() {
    if (busy || !changed()) return;
    busy = true;
    status();
    try {
      const sent = clone(doc), oldDraft = draftKey(), first = !id;
      const out = await api('/api/models', { ...sent, id });
      if (doc.title === sent.title) doc.title = out.title;
      id = out.id;
      saved = keyOf(out);
      store(s => s.removeItem(oldDraft));
      if (stage.dead) return;
      disk = null;
      showDisk();
      onSaved({ id, first });
    } catch (e) {
      if (!stage.dead) say(`Not saved: ${esc(e.message)}`);
      return e.message;
    } finally {
      busy = false;
      if (!stage.dead) panels();
    }
  }
  const draftOf = key => store(s => JSON.parse(s.getItem(`model-draft:${key}`)));
  /** Saves under a name, from the first person menu. A new name makes a new build and leaves the old one as it was last saved. Returns { error }, { taken } when another build has the name, or {}. */
  async function saveAs(name, replace) {
    name = name.trim();
    if (!name) return { error: 'Give it a name first.' };
    if (busy) return { error: 'Still saving.' };
    let all;
    try { all = await api('/api/models'); } catch (e) { return { error: `Not saved: ${e.message}` }; }
    const twin = all.find(m => m.id !== id && String(m.title).trim().toLowerCase() === name.toLowerCase());
    if (twin && !replace) return { taken: twin.title };
    const was = { id, title: doc.title, saved }, oldDraft = draftKey(), other = id && store(s => s.getItem('model-draft:new')); // an unsaved build of its own
    if (twin) id = twin.id; else if (id && name !== JSON.parse(saved || '[]')[0]) id = null;
    const moved = id !== was.id;
    if (moved) saved = '';
    doc.title = name;
    const error = await save();
    if (other) store(s => s.setItem('model-draft:new', other));
    if (error) {
      ({ id, saved } = was);
      doc.title = was.title;
      if (!stage.dead) panels();
      return { error: `Not saved: ${error}` };
    }
    if (moved) { store(s => s.removeItem(oldDraft)); onSaved({ id, first: true }); }
    return {};
  }
  /** Every build that can be opened: [{ id, title, parts, note }]. id is null for the unsaved one, and aside:<n> for older unsaved ones. */
  async function builds() {
    const all = (await api('/api/models')).filter(m => !m.error && m.id !== 'live-build').map(m => ({ id: m.id, title: m.title, parts: m.parts.length, note: m.id === id ? (changed() ? 'open now, goes back to the saved one' : 'open now') : draftOf(m.id) ? 'has unsaved changes' : '' }));
    const loose = id && draftOf('new');
    return [...(loose?.parts?.length ? [{ id: null, title: loose.title, parts: loose.parts.length, note: 'never saved' }] : []), ...aside().map((m, i) => ({ id: `aside:${i}`, title: m.title, parts: m.parts.length, note: 'never saved' })).reverse(), ...all.sort((a, b) => a.title.localeCompare(b.title))];
  }
  /** Opens another build in place, or an empty one for 'fresh'. Unsaved work on this one stays kept in the browser. Loading the one that is open goes back to the saved version, as one undo step. */
  async function load(next) {
    if (next === 'fresh') { setAside(); next = null; }
    const n = /^aside:/.test(next ?? '') && Number(next.slice(6)), back = n !== false && aside()[n];
    if (back) {
      store(s => s.setItem(ASIDE, JSON.stringify(aside().filter((_, i) => i !== n))));
      setAside();
      store(s => s.setItem('model-draft:new', JSON.stringify(back)));
      next = null;
    }
    const m = next ? (await api('/api/models')).find(x => x.id === next && !x.error) : { title: 'Untitled model', summary: '', parts: [] };
    if (!m) throw new Error('That build no longer exists.');
    disk = null;
    if (next && next === id) { disk = m; DO.load(); return; }
    id = next;
    saved = keyOf(m);
    steps = m.steps;
    asked = askedIn(m);
    const kept = draftOf(id ?? 'new'), use = Array.isArray(kept?.parts) ? kept : m;
    if (id && use === kept && kept.base !== saved) disk = clone(m);
    doc = { title: use.title, summary: use.summary || '', parts: clone(use.parts) };
    undo = [];
    redo = [];
    pickOut([]);
    showDisk();
    refresh();
    history.replaceState(null, '', `#model/${id ?? 'new'}`);
  }
  /** A picture of a build from the list that builds() gives, as you last had it, unsaved changes included. '' for an empty one. */
  async function picture(which) {
    const n = /^aside:/.test(which ?? '') && Number(which.slice(6));
    const latest = n !== false ? aside()[n] : which === id ? doc : draftOf(which ?? 'new');
    const parts = latest?.parts?.length ? latest.parts : which && n === false ? (await api('/api/models')).find(m => m.id === which)?.parts : [];
    if (!parts?.length) return '';
    return thumbnail(buildModel(parts, { plain: look !== 'game' })); // not freed: the pieces share theirs with the open view
  }
  /** Deletes a build from the list that builds() gives. Deleting the one that is open leaves an empty new one. */
  async function discard(which) {
    const n = /^aside:/.test(which ?? '') && Number(which.slice(6));
    if (n !== false) return store(s => s.setItem(ASIDE, JSON.stringify(aside().filter((_, i) => i !== n))));
    if (which) await api('/api/models/delete', { id: which });
    store(s => s.removeItem(`model-draft:${which ?? 'new'}`));
    if (which && which === id) await load('fresh');
  }
  async function trash() {
    if (!confirm(id ? `Delete "${doc.title}"? A copy is kept in data/trash.` : 'Discard this model? It was never saved.')) return;
    try {
      if (id) await api('/api/models/delete', { id });
      store(s => s.removeItem(draftKey()));
      onDeleted();
    } catch (e) { say(`Not deleted: ${esc(e.message)}`); }
  }
  async function download() {
    try {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await exportGlb(doc.parts, { plain: look !== 'game' }));
      a.download = `${doc.title.replace(/[^\w -]+/g, '').trim() || 'model'}.glb`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) { say(`Export failed: ${esc(e.message)}`); }
  }
  const DO = {
    steps: playSteps,
    walk,
    back: () => {
      const list = aside(), old = list.pop();
      if (!old) return;
      change(() => { Object.assign(doc, { title: old.title, summary: old.summary || '', parts: old.parts }); pickOut([]); });
      store(s => s.setItem(ASIDE, JSON.stringify(list)));
      say('');
      stage.fit();
    },
    plan: () => {
      if (BUILDING.includes(tool)) planWheel({ x: $('#m-stage').clientWidth / 2, y: $('#m-stage').clientHeight / 2 });
      else setTool(lastPiece);
    },
    save, trash, export: download,
    undo: () => step(undo, redo),
    redo: () => step(redo, undo),
    fit: () => stage.fit(),
    remove: () => { if (picked().length) removeParts(picked()); },
    turn: () => {
      const why = turnAll(picked());
      if (why) $('#m-hint').textContent = why;
    },
    copy: () => change(() => {
      const p = clone(doc.parts[selected]);
      p.pos[0] = round(p.pos[0] + .5);
      selected = doc.parts.push(p) - 1;
    }),
    load: () => {
      const d = disk;
      disk = null;
      saved = keyOf(d);
      doc.title = d.title;
      doc.summary = d.summary || '';
      showDisk();
      change(() => { doc.parts = clone(d.parts); asked = askedIn(d); pickOut([]); });
      steps = d.steps;
      if (asked.size) stage.fit();
      if (steps) playSteps();
    },
  };

  // ---------- input ----------
  el.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.step) player?.go(Number(b.dataset.step));
    else if (b.dataset.do) DO[b.dataset.do]();
    else if (b.dataset.tool) setTool(b.dataset.tool);
    else if (b.dataset.pick) { tool = 'hammer'; clearGhost(); pickOut([Number(b.dataset.pick)]); refresh(); }
    else if (b.dataset.mode) { gizmo.setMode(b.dataset.mode); refresh(); }
  });
  el.addEventListener('change', e => {
    const t = e.target, p = doc.parts[selected];
    if (t.id === 'm-grade') grade = t.value;
    else if (t.id === 'm-cut') { cut = Number(t.value); pickOut([]); refresh(); }
    else if (t.id === 'm-look') { look = t.value; refresh(); }
    else if (t.id === 'm-hits') { hits = Number(t.value); refresh(); }
    else if (t.id === 'm-xray') { xray = t.checked; refresh(); }
    else if (t.id === 'm-order') { order = t.checked; refresh(); }
    else if (t.id === 'm-soft') { soft = t.checked; refresh(); }
    else if (t.dataset.set === 'grade' && group.length) regrade(group, t.value);
    else if (t.dataset.set && p) {
      if (t.dataset.set === 'color') color = t.value;
      change(() => { p[t.dataset.set] = t.value; });
    } else if (t.dataset.num && p) {
      const [field, i] = t.dataset.num.split('.'), v = t.valueAsNumber;
      if (!Number.isFinite(v) || (field === 'size' && v <= 0)) return inspector();
      change(() => {
        if (field === 'rot' && kindOf(p) === 'item') { p.rot = v; return; }
        const now = field === 'rot' && !Array.isArray(p.rot) ? [0, p.rot || 0, 0] : p[field] || [1, 1, 1];
        p[field] = now.map((x, n) => n === Number(i) ? v : x);
      });
    }
  });
  el.addEventListener('input', e => {
    if (e.target.id === 'm-title') { doc.title = e.target.value; status(); }
    if (e.target.id === 'm-summary') { doc.summary = e.target.value; status(); }
  });
  const keys = e => {
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && k === 's') { e.preventDefault(); return save(); }
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'checkbox') return;
    if (ctrl && (k === 'z' || k === 'y')) { e.preventDefault(); return k === 'y' || e.shiftKey ? DO.redo() : DO.undo(); }
    if (ctrl || e.altKey) return;
    if (player) { // the building keys rest while steps are shown
      if (k === 'arrowright') player.next();
      else if (k === 'arrowleft') player.back();
      else if (k === 'escape') player.close();
      else if (k === 'f') stage.fit();
      else if (k === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); player.play(); }
      return;
    }
    if (k === 'r' && tool === 'hammer') { // one piece per press, so holding the key cannot eat through a base
      const i = !e.repeat && pointer ? cast(pointer)?.index ?? -1 : -1;
      if (i >= 0) removeParts([i]);
      return;
    }
    if (k === 'escape') setTool('hammer');
    else if (k === 'f') stage.fit();
    else if (k === 'c') cycleHits();
    else if (k === 'x') { xray = $('#m-xray').checked = !xray; refresh(); }
    else if (k === 'delete' || k === 'backspace') DO.remove();
    else if ((k === 'r' || k === 'e') && PIECES[tool]) { turns++; spots = null; lastKey = ''; moveGhost(); }
    else if (k === 'e' && picked().some(i => PIECES[doc.parts[i].type])) DO.turn();
  };
  addEventListener('keydown', keys);

  if (!gameModels) look = 'plain';
  refresh();
  stage.fit();
  if (steps && keyOf(doc) === saved) playSteps();
  showDisk();
  try {
    const from = JSON.parse(sessionStorage.getItem(KEPT));
    sessionStorage.removeItem(KEPT);
    if (from?.hash === location.hash && performance.getEntriesByType('navigation')[0]?.type === 'reload') walk(from);
  } catch { /* the normal view is fine too */ }
  const kept = !id && !doc.parts.length && aside().at(-1);
  if (kept) say(`You have an unsaved model with ${kept.parts.length} part${kept.parts.length === 1 ? '' : 's'} from before. <button type="button" class="ask" data-do="back">Bring it back</button>`);
  return {
    destroy() { walker?.close(); player?.close(); wheel?.close(); removeEventListener('keydown', keys); gizmo.dispose(); stage.destroy(); },
    /** Adds a whole model in one undo step: on foot in front of you with its door towards you, and further off where something is in the way. */
    spawn(parts) {
      if (!parts.length) return;
      const door = parts.find(p => p.type === 'door' || p.type === 'wall.doorway') ?? { pos: [0, 0, 0], rot: 0 };
      const you = walker?.at() ?? { x: 0, z: 8, yaw: 0 }, to = [-Math.sin(you.yaw), -Math.cos(you.yaw)];
      const turn = Math.round(you.yaw * 180 / Math.PI - door.rot), a = turn * Math.PI / 180;
      const placed = away => parts.map(p => {
        const x = p.pos[0] - door.pos[0], z = p.pos[2] - door.pos[2];
        const rot = r => (((r || 0) + turn) % 360 + 360) % 360;
        return { ...clone(p), pos: [you.x + to[0] * away + x * Math.cos(a) + z * Math.sin(a), p.pos[1], you.z + to[1] * away + z * Math.cos(a) - x * Math.sin(a)].map(round),
          rot: Array.isArray(p.rot) ? [p.rot[0], rot(p.rot[1]), p.rot[2]] : rot(p.rot) };
      });
      let away = 8, all = placed(away);
      while (away < 100 && all.some(p => blocker(p, doc.parts))) all = placed(away += 1.5);
      collapsing(() => doc.parts.push(...all));
    },
    /** The build as it is now, saved or not. */
    parts: () => clone(doc.parts),
    /** Where someone on foot stands and which way they look, or ''. */
    standing() {
      const at = walker?.at();
      return at ? `at x,z ${at.x.toFixed(1)}, ${at.z.toFixed(1)} facing ${(-Math.sin(at.yaw)).toFixed(2)}, ${(-Math.cos(at.yaw)).toFixed(2)}` : '';
    },
    /** A model file changed on disk: take it when there is nothing to lose, otherwise ask. */
    onDisk(models) {
      if (!id || busy) return;
      const now = models.find(m => m.id === id);
      if (!now) { saved = ''; say('This model was deleted. Save to bring it back.'); return status(); }
      if (now.error) return say(esc(now.error));
      const k = keyOf(now), clean = !changed();
      if (k === saved) return;
      disk = now;
      if (clean || k === keyOf(doc)) DO.load(); else showDisk();
    },
  };
}

export function mountFile(el, file, { api, onDeleted }) {
  el.innerHTML = `<div class="studio file">
    <div class="studio-bar"><a href="#models">All models</a><h2>${esc(file)}</h2><span class="note" id="f-info" role="status">Loading</span><span class="spacer"></span>
      <label><input type="checkbox" id="f-wire"> Wireframe</label>
      <button type="button" class="ask" data-do="fit">Fit view</button><button type="button" class="ask" data-do="trash">Delete</button></div>
    <div class="stage" id="f-stage"></div></div>`;
  const info = el.querySelector('#f-info'), stage = new Stage(el.querySelector('#f-stage'));
  let root = null;
  el.addEventListener('click', async e => {
    const act = e.target.closest('button')?.dataset.do;
    if (act === 'fit') stage.fit();
    if (act === 'trash' && confirm(`Delete "${file}"? A copy is kept in data/trash.`)) {
      try { await api('/api/models/delete', { file }); onDeleted(); } catch (err) { info.textContent = `Not deleted: ${err.message}`; }
    }
  });
  el.querySelector('#f-wire').onchange = e => {
    root?.traverse(o => { for (const m of [o.material].flat()) if (m) m.wireframe = e.target.checked; });
    stage.redraw();
  };
  loadFile(file).then(o => {
    if (stage.dead) return freeObject(o);
    root = o;
    let tris = 0;
    o.traverse(m => {
      if (!m.isMesh) return;
      m.castShadow = m.receiveShadow = true;
      tris += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;
    });
    stage.content.add(o);
    stage.fit();
    const s = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
    info.textContent = `${Math.round(tris).toLocaleString()} triangles, ${[s.x, s.y, s.z].map(v => round(v).toLocaleString()).join(' × ')} units`;
  }).catch(e => { info.textContent = `Could not open this file: ${e.message}`; info.className = 'error'; });
  return { destroy() { if (root) freeObject(root); stage.destroy(); } };
}
