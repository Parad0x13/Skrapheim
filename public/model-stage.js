// Draws models: part geometry, the 3D view, read-only viewers and gallery thumbnails.
import * as THREE from 'three';
import { OrbitControls } from '/vendor/three/controls/OrbitControls.js';
import { GRADES, PIECES, FOUNDATION_TOP, STOREY, OFFSET, LEAF, RIM, data, isHatch, roofFill, roofJoins, shapesOf } from '/model-snap.js';
import { DOOR, hatchAt, swingAt } from '/walk.js';
import { available as gameModels, gameHits, gameModel } from '/model-assets.js';

export { gameModels };

const T = .2; // wall thickness
const DOOR_COLOR = { wood: '#a3713f', metal: '#566168', armored: '#34444f' };
const SOFT = '#d8502f', BACKDROP = '#20211e';

const flat = g => { const f = g.toNonIndexed(); f.computeVertexNormals(); return f; };
const wedge = () => {
  const s = new THREE.Shape([new THREE.Vector2(-.5, -.5), new THREE.Vector2(.5, -.5), new THREE.Vector2(.5, .5)]);
  return new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false }).translate(0, 0, -.5).rotateY(-Math.PI / 2);
};
const rim = () => { // a triangle with only its border
  const at = r => [60, 180, 300].map(a => a * Math.PI / 180).map(a => new THREE.Vector2(r * Math.sin(a), -r * Math.cos(a))), s = new THREE.Shape(at(Math.sqrt(3)));
  s.holes.push(new THREE.Path(at(Math.sqrt(3) - RIM * 2)));
  return new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false }).translate(0, 0, -.5).rotateX(-Math.PI / 2);
};
// shared for the life of the page: every unit is 1 x 1 x 1 around its centre and gets scaled
const UNITS = {
  box: new THREE.BoxGeometry(1, 1, 1), cylinder: new THREE.CylinderGeometry(.5, .5, 1, 32), cone: new THREE.ConeGeometry(.5, 1, 32),
  sphere: new THREE.SphereGeometry(.5, 32, 20), wedge: wedge(),
  tri: flat(new THREE.CylinderGeometry(Math.sqrt(3), Math.sqrt(3), 1, 3, 1, false, Math.PI / 3)), rim: rim(),
};
const EDGES = Object.fromEntries(Object.entries(UNITS).map(([k, g]) => [k, new THREE.EdgesGeometry(g, 30)]));
const mats = new Map();
// The building plan's see-through blue, with colours sampled from a screenshot: dark where you face it, bright where the surface turns away.
const PLANS = { ghost: ['#5878ad', '#b4f5ff'], 'ghost-blocked': ['#a8352c', '#ffb09a'] };
function planLook(m, look) {
  const [dark, bright] = PLANS[look].map(c => `vec3(${new THREE.Color(c).toArray().map(v => v.toFixed(4)).join()})`);
  Object.assign(m, { transparent: true, opacity: .9, toneMapped: false });
  m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `
    outgoingLight = mix(${dark}, ${bright}, smoothstep(.2, .9, 1. - abs(dot(normal, normalize(vViewPosition)))));
    #include <opaque_fragment>`); };
  m.customProgramCacheKey = () => look;
  return m;
}
// Blue flecks with dark rims on the piece the hammer points at, fixed to its surface. Size, share and colours are matched to the user's screenshot.
function fleckLook(m) {
  const [blue, rim] = ['#1f74c8', '#0a1030'].map(c => `vec3(${new THREE.Color(c).toArray().map(v => v.toFixed(4)).join()})`);
  m.onBeforeCompile = s => {
    s.vertexShader = `varying vec3 vFleck;\n${s.vertexShader}`.replace('#include <project_vertex>', '#include <project_vertex>\nvFleck = (modelMatrix * vec4(transformed, 1.)).xyz / .0045;');
    s.fragmentShader = `varying vec3 vFleck;
      float fleckAt(vec3 p) { p = fract(mod(p, 289.) * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      float flecks(vec3 p) {
        vec3 i = floor(p), f = fract(p); f *= f * (3. - 2. * f);
        vec2 o = vec2(0., 1.);
        return mix(mix(mix(fleckAt(i), fleckAt(i + o.yxx), f.x), mix(fleckAt(i + o.xyx), fleckAt(i + o.yyx), f.x), f.y),
          mix(mix(fleckAt(i + o.xxy), fleckAt(i + o.yxy), f.x), mix(fleckAt(i + o.xyy), fleckAt(i + o.yyy), f.x), f.y), f.z);
      }\n${s.fragmentShader}`.replace('#include <opaque_fragment>', `
      float fleck = flecks(vFleck);
      outgoingLight = mix(outgoingLight * 1.4, ${rim}, smoothstep(.52, .6, fleck) * .9);
      outgoingLight = mix(outgoingLight, ${blue}, smoothstep(.6, .68, fleck));
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'aimed';
  return m;
}
function applyLook(m, look) {
  if (look === 'aimed') return fleckLook(m);
  if (PLANS[look]) return planLook(m, look);
  if (look.startsWith('ghost')) Object.assign(m, { transparent: true, opacity: .6, depthWrite: false });
  if (look === 'ghost-xray') {
    m.opacity = .14;
    m.alphaTest *= m.opacity; // the cutoff is compared after opacity is applied
  }
  if (look === 'asked') { m.color.set('#ff9a2e'); m.emissive.set('#ff7a00'); m.emissiveIntensity = .45; }
  if (look === 'new') { m.color.set('#8fe06f'); m.emissive.set('#3f9a2a'); m.emissiveIntensity = .35; }
  if (look === 'selected') { m.emissive.set('#3f86b5'); m.emissiveIntensity = .3; }
  return m;
}
function material(color, look = '') {
  const key = color + look;
  if (!mats.has(key)) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: .9 });
    mats.set(key, applyLook(m, look));
  }
  return mats.get(key);
}
const LINE = new THREE.LineBasicMaterial({ color: '#161715', transparent: true, opacity: .6 });

export function rotation(part) {
  const r = Array.isArray(part.rot) ? part.rot : [0, part.rot || 0, 0];
  return r.map(d => d * Math.PI / 180);
}
const stairs = new Map();
function stairShape(type) {
  if (!stairs.has(type)) {
    const { v, i } = data.pieces[type].mesh, g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.setIndex(i);
    const solid = flat(g);
    stairs.set(type, [solid, new THREE.EdgesGeometry(solid, 30)]);
  }
  return stairs.get(type);
}
const looks = new Map();
function dressed(base, look) {
  if (!look) return base;
  const key = base.uuid + look;
  if (!looks.has(key)) looks.set(key, applyLook(base.clone(), look));
  return looks.get(key);
}
/** The game's model for a part, as a group in the part's own space, or null when there is none. */
function gameMesh(part, look, open, half = '', joins = []) {
  const piece = PIECES[part.type], name = `${part.type}${piece.grades ? `.${part.grade}` : ''}${open ? '.open' : ''}${half}`;
  const alone = piece.kind === 'shape' ? null : gameModel(name, piece.base ? -Math.max(part.pos[1], .01) : undefined);
  if (!alone) return null;
  const prims = [...alone, ...joins.flatMap(j => gameModel(`${name}.${j}`) ?? [])];
  const g = new THREE.Group(), { p, q } = OFFSET(part.type);
  g.position.set(...p);
  g.quaternion.set(...q);
  for (const { geometry, material: m } of prims) {
    const mesh = new THREE.Mesh(geometry, dressed(m, look));
    mesh.castShadow = mesh.receiveShadow = !look.startsWith('ghost');
    g.add(mesh);
  }
  return g;
}
const HIT = { solid: '#ff8a1f', move: '#35c9ff', build: '#c77dff' };
const HIT_FACE = Object.fromEntries(Object.entries(HIT).map(([k, color]) => [k, [1, 2].map(n => new THREE.MeshStandardMaterial({ color, roughness: 1, transparent: n === 1 || k !== 'solid', opacity: k !== 'solid' ? .18 : n === 1 ? .3 : 1, depthWrite: n === 2 && k === 'solid', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: n === 1 ? -2 : 1, polygonOffsetUnits: 1 }))]));
const HIT_EDGE = Object.fromEntries(Object.entries(HIT).map(([k, color]) => [k, new THREE.LineBasicMaterial({ color: k === 'solid' ? '#3a1c00' : color })]));
/** The game's collision shapes for a part, in the same place as its model. Nothing can be pointed at through them: the model itself does that. */
function hitMesh(part, mode, open, half = '', joins = []) {
  const name = `${part.type}${PIECES[part.type].grades ? `.${part.grade}` : ''}${open ? '.open' : ''}${half}`, g = new THREE.Group(), { p, q } = OFFSET(part.type);
  g.position.set(...p);
  g.quaternion.set(...q);
  g.userData.hits = true;
  for (const { kind, geometry, edges } of [name, ...joins.map(j => `${name}.${j}`)].flatMap(gameHits)) {
    const face = new THREE.Mesh(geometry, HIT_FACE[kind][mode - 1]), line = new THREE.LineSegments(edges, HIT_EDGE[kind]);
    face.raycast = line.raycast = () => {};
    g.add(face, line);
  }
  return g;
}
/** As in the game, the blue preview of a door stands ajar towards the side it will open to, turned around its middle. Fitted to two screenshots. */
const ROLLED = [['box', [2.8, .25, .25], [0, 2.7, -.267]]]; // a garage door rolled up, as a simple shape where the game has its roller
const AJAR = 10 * Math.PI / 180;
/** Turns a drawn hinged door, or both halves of a double one, to an angle in degrees; other is for the right half. */
export function swingDoor(object, part, angle, other = angle) {
  if (part.type === 'door.double') object.userData.halves.forEach((h, i) => { h.rotation.y = (i ? other : -angle) * Math.PI / 180; });
  else { // around the hinge, on the side away from the handle
    const turn = ((object.userData.angle ?? 0) - angle) * Math.PI / 180, hinge = new THREE.Vector3(DOOR.hinge[0], 0, DOOR.hinge[1]).applyQuaternion(object.quaternion).add(object.position), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn);
    object.position.sub(hinge).applyQuaternion(q).add(hinge);
    object.quaternion.premultiply(q);
  }
  object.userData.angle = angle;
}
/** Puts the parts of a drawn hatch's lid where the game's animation has them: lid from hatchAt(). */
export function foldHatch(object, lid) {
  for (const { name, p, q } of lid?.parts ?? []) { const part = object.userData.lid?.[name]; part?.position.set(...p); part?.quaternion.set(...q); }
}
/**
 * One part as a group, or null when the type is unknown.
 * look: '', 'selected', 'asked' (orange: Claude wants it checked), 'new' (green: just placed), 'aimed' (blue flecks: under the hammer), 'ghost', 'ghost-blocked' or 'ghost-xray'. tint: draw as a simple shape in this colour. plain: simple shape. open: a garage door rolled up. A door whose part says `open` is drawn open. hits: 1 draws the game's collision shapes over it, 2 draws them instead of it. parts: everything around it, so that a roof joins the roofs beside it.
 */
export function buildPart(part, { look = '', soft = false, plain = false, tint, open = part.type === 'door.garage' && !!part.open, parts, hits = 0 } = {}) {
  const piece = PIECES[part.type];
  if (!piece) return null;
  const joins = piece.kind === 'roof' ? roofJoins(part, parts) : [];
  const g = new THREE.Group(), real = plain || tint ? null : gameMesh(part, look, open, '', joins), shapes = open ? ROLLED : shapesOf(isHatch(part) && part.open ? { ...part, rolled: true } : part);
  const held = look === 'ghost' || look === 'ghost-blocked'; // not built yet
  const base = tint || (piece.kind === 'door' ? DOOR_COLOR[part.grade] || DOOR_COLOR.metal : GRADES[part.grade]?.color || part.color || '#9a9a90');
  const place = (o, size, pos, tilt) => {
    o.scale.set(...size);
    o.position.set(pos[0], pos[1] + size[1] / 2, pos[2]);
    if (tilt) o.rotation.x = tilt;
    g.add(o);
    return o;
  };
  if (real) g.add(real);
  else if (piece.kind === 'stairs') {
    const [solid, lines] = stairShape(part.type), m = new THREE.Mesh(solid, material(base, look));
    m.castShadow = m.receiveShadow = !look.startsWith('ghost');
    g.add(m);
    if (!look.startsWith('ghost')) g.add(new THREE.LineSegments(lines, LINE));
  } else for (const [shape, size, pos, color, tilt] of shapes) {
    const m = place(new THREE.Mesh(UNITS[shape], material(tint || color || base, look)), size, pos, tilt);
    if (look.startsWith('ghost')) continue;
    m.castShadow = m.receiveShadow = true;
    place(new THREE.LineSegments(EDGES[shape], LINE), size, pos, tilt);
  }
  if (!real) for (const tri of roofFill(part.type, joins)) {
    const geo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(tri.flatMap(([x, y, z]) => [x, y + .1, z]), 3));
    geo.computeVertexNormals();
    const m = material(base, look).clone();
    m.side = THREE.DoubleSide;
    g.add(new THREE.Mesh(geo, m));
    if (!look.startsWith('ghost')) g.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), LINE));
  }
  if (part.type === 'door.double') { // each half on a hinge of its own, so it can be turned: userData.halves, left and right
    const flat = [-1, 1].map(s => real ? [] : g.children.filter(o => o.scale.x === LEAF.wide && Math.sign(o.position.x) === s));
    g.userData.halves = ['left', 'right'].map((side, i) => {
      const hinge = new THREE.Group(), x = (i ? 1 : -1) * LEAF.wide, mine = real ? [gameMesh(part, look, false, `.${side}`)].filter(Boolean) : flat[i];
      hinge.position.x = x;
      for (const o of mine) { o.position.x -= x; hinge.add(o); }
      if (held) hinge.rotation.y = i ? AJAR : -AJAR; // as in the game's own preview
      g.add(hinge);
      return hinge;
    });
  }
  if (isHatch(part) && real) { // what moves hangs in a group of its own: userData.lid, by name
    const { p, q } = OFFSET(part.type), lid = new THREE.Group();
    lid.position.set(...p);
    lid.quaternion.set(...q);
    g.userData.lid = {};
    for (const { name } of hatchAt(part, false, 99)?.parts ?? []) {
      const moves = new THREE.Group(), home = o => { o.position.set(0, 0, 0); o.quaternion.identity(); return o; }, mesh = gameMesh(part, look, false, `.${name}`);
      if (mesh) moves.add(home(mesh));
      if (hits && !look.startsWith('ghost')) { if (hits === 2) moves.traverse(o => { if (o.isMesh) o.visible = false; }); moves.add(home(hitMesh(part, hits, false, `.${name}`))); }
      g.userData.lid[name] = moves;
      lid.add(moves);
    }
    g.add(lid);
    if (part.open && !held) foldHatch(g, hatchAt(part, true, 99));
  }
  if (soft && piece.kind === 'wall') {
    for (const [, size, pos] of shapes) place(new THREE.Mesh(UNITS.box, material(SOFT, look)), [size[0] - (size[0] > 2.9 ? .4 : 0), size[1], .02], [pos[0], pos[1], pos[2] - T / 2 - (real ? .06 : .01)]);
  }
  if (hits && !look.startsWith('ghost') && piece.kind !== 'shape') {
    if (hits === 2) g.traverse(o => { if ((o.isMesh || o.isLineSegments) && !o.parent.userData.hits) o.visible = false; }); // still there to be pointed at
    g.add(hitMesh(part, hits, open, '', joins));
    g.userData.halves?.forEach((h, i) => { const half = hitMesh(part, hits, false, i ? '.right' : '.left'); half.position.x -= h.position.x; h.add(half); });
  }
  g.position.set(...part.pos);
  g.rotation.set(...rotation(part));
  if (part.type === 'door' && held) g.rotateY(-AJAR);
  if (part.open && !held && ['door', 'door.double'].includes(part.type)) { const { angle, other } = swingAt(true, 99, part.type === 'door.double'); swingDoor(g, part, angle, other); }
  return g;
}
const BARRIERS = ['wall', 'door', 'roof', 'plate'];
/**
 * Finds the layer of walls, doors, floors and roofs between the camera and the rest of a model.
 * Returns a function: camera position -> Set of part indexes. `shown(i)` says whether part i is visible.
 */
export function frontLayer(parts, shown) {
  const ray = new THREE.Raycaster(), bodies = [], barriers = [];
  parts.forEach((p, index) => {
    const body = shown(index) && buildPart(p, { plain: true, look: 'ghost', parts });
    if (!body) return;
    body.updateMatrixWorld(true);
    body.traverse(o => { o.userData.part = index; });
    bodies.push(body);
    if (!BARRIERS.includes(PIECES[p.type].kind) || PIECES[p.type].base) return;
    const meshes = body.children.filter(o => o.isMesh), at = meshes.length > 1 ? [[0, 0]] : [[0, 0], [.3, .3], [-.3, .3], [.3, -.3], [-.3, -.3]];
    const flat = !!PIECES[p.type].sides;
    barriers.push({ index, points: meshes.flatMap(m => at.map(([x, y]) => m.localToWorld(flat ? new THREE.Vector3(x * .6, 0, y * .6) : new THREE.Vector3(x, y, 0)))) });
  });
  const solid = new Set(barriers.map(b => b.index));
  return eye => new Set(barriers.filter(({ index, points }) => {
    let votes = 0;
    for (const point of points) {
      ray.set(eye, point.clone().sub(eye).normalize());
      const hits = ray.intersectObjects(bodies, true), mine = hits.filter(h => h.object.userData.part === index);
      if (!mine.length) continue;
      const others = hits.filter(h => h.object.userData.part !== index);
      // nothing solid in front, and something of the model behind: a far wall has only open air behind it
      if (!others.some(h => solid.has(h.object.userData.part) && h.distance < mine[0].distance - .05) && others.some(h => h.distance > mine.at(-1).distance + .05)) votes++;
    }
    return votes * 2 >= points.length;
  }).map(b => b.index));
}
export function buildModel(parts, options) {
  const g = new THREE.Group();
  for (const p of parts) { const o = buildPart(p, { ...options, parts }); if (o) g.add(o); }
  return g;
}
/** Parts at or above the ceiling of storey n are hidden; 0 shows everything. */
export const visibleAt = (part, n) => !n || part.pos[1] < FOUNDATION_TOP + STOREY * n - .01;
export const storeys = parts => parts.reduce((n, p) => Math.max(n, Math.ceil((p.pos[1] - FOUNDATION_TOP + .02) / STOREY)), 1);

function newRenderer() {
  const r = new THREE.WebGLRenderer({ antialias: true });
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  return r;
}
function newScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKDROP);
  const sun = new THREE.DirectionalLight('#fff3df', 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = .04;
  const fill = new THREE.DirectionalLight('#bcd3e6', .7);
  scene.add(new THREE.HemisphereLight('#dfe6ea', '#5d574c', 1.7), sun, sun.target, fill, fill.target);
  scene.userData = { sun, fill };
  return scene;
}
function light(scene, c, radius) {
  const { sun, fill } = scene.userData, s = sun.shadow.camera, r = radius * 1.15;
  sun.target.position.copy(c);
  sun.position.copy(c).add(new THREE.Vector3(.55, 1, .35).normalize().multiplyScalar(radius * 3));
  fill.target.position.copy(c);
  fill.position.copy(c).add(new THREE.Vector3(-1, .5, -1).multiplyScalar(radius * 3));
  Object.assign(s, { left: -r, right: r, top: r, bottom: -r, near: radius * .5, far: radius * 6 });
  s.updateProjectionMatrix();
}
// aims camera and sun so the whole object fits
function frame(object, camera, scene) {
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) box.set(new THREE.Vector3(-4, 0, -4), new THREE.Vector3(4, 3, 4));
  const c = box.getCenter(new THREE.Vector3()), radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, .01);
  const half = Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.min(1, camera.aspect));
  const dist = radius / Math.sin(half) * .95;
  camera.position.copy(c).addScaledVector(new THREE.Vector3(.75, .7, 1).normalize(), dist);
  camera.near = dist / 200;
  camera.far = dist * 20;
  camera.updateProjectionMatrix();
  camera.lookAt(c);
  light(scene, c, radius);
  return { c, radius, dist };
}

/** A canvas with orbit controls. Draws only when something changes, so it costs nothing while idle. */
export class Stage {
  constructor(el, { zoom = true } = {}) {
    this.el = el;
    this.renderer = newRenderer();
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.append(this.renderer.domElement);
    this.scene = newScene();
    this.camera = new THREE.PerspectiveCamera(45, 1, .05, 500);
    this.content = new THREE.Group();
    this.scene.add(this.content);
    this.draw = this.draw.bind(this);
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableZoom = zoom;
    // Left-drag moves the view; right-drag turns it, and so does the middle button, for when the building plan holds the right one.
    // Shift, Ctrl and Cmd make OrbitControls swap the two, so they are swapped beforehand to leave them without effect.
    this.renderer.domElement.addEventListener('pointerdown', e => {
      const [pan, turn] = e.shiftKey || e.ctrlKey || e.metaKey ? [THREE.MOUSE.ROTATE, THREE.MOUSE.PAN] : [THREE.MOUSE.PAN, THREE.MOUSE.ROTATE];
      this.orbit.mouseButtons = { LEFT: pan, MIDDLE: turn, RIGHT: turn };
    }, true);
    this.orbit.addEventListener('change', () => this.redraw());
    this.sizer = new ResizeObserver(() => this.resize());
    this.sizer.observe(el);
    this.resize();
    if (zoom) this.walk(); // not for the small views inside a page
  }
  /** W, A, S and D slide the view over the ground for as long as they are held. */
  walk() {
    const held = new Set(), stop = () => held.clear();
    let last = 0;
    const move = now => {
      if (this.dead || !held.size) { last = 0; return; }
      const time = last ? Math.min(now - last, 50) / 1000 : 1 / 60, side = held.has('KeyD') - held.has('KeyA'), ahead = held.has('KeyW') - held.has('KeyS');
      last = now;
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrix, 0), front = new THREE.Vector3(0, 1, 0).cross(right);
      const go = right.multiplyScalar(side).addScaledVector(front, ahead);
      if (go.lengthSq()) {
        const was = this.orbit.target.clone();
        // further away means faster, so crossing the screen takes about as long at any zoom
        this.orbit.target.addScaledVector(go.normalize(), time * Math.max(2, this.camera.position.distanceTo(was)) * .9).clampLength(0, 300);
        this.camera.position.add(this.orbit.target).sub(was);
        this.orbit.update();
      }
      requestAnimationFrame(move);
    };
    const down = e => {
      if (this.walking || !/^Key[WASD]$/.test(e.code) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'checkbox') return;
      if (!held.size) requestAnimationFrame(move);
      held.add(e.code);
    };
    const up = e => held.delete(e.code);
    addEventListener('keydown', down);
    addEventListener('keyup', up);
    addEventListener('blur', stop);
    this.unwalk = () => { stop(); removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', stop); };
  }
  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.draw();
  }
  redraw() { this.pending ??= requestAnimationFrame(this.draw); }
  draw() {
    cancelAnimationFrame(this.pending);
    this.pending = undefined;
    if (this.dead) return;
    this.renderer.render(this.scene, this.camera);
    this.afterDraw?.();
  }
  fit() {
    const { c, radius, dist } = frame(this.content, this.camera, this.scene);
    this.orbit.target.copy(c);
    this.orbit.minDistance = radius / 20;
    this.orbit.maxDistance = dist * 6;
    this.orbit.update();
    this.redraw();
  }
  relight() {
    const s = new THREE.Box3().setFromObject(this.content).getBoundingSphere(new THREE.Sphere());
    if (s.radius > 0) light(this.scene, s.center, s.radius);
  }
  destroy() {
    this.dead = true;
    this.unwalk?.();
    this.sizer.disconnect();
    this.orbit.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}

// ---------- uploaded files ----------
export function freeObject(root) {
  root.traverse(o => {
    o.geometry?.dispose();
    for (const m of [o.material].flat()) {
      if (!m) continue;
      for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
      m.dispose();
    }
  });
}
export async function loadFile(file) {
  const url = `/model-files/${encodeURIComponent(file)}`, ext = file.split('.').pop().toLowerCase();
  if (ext === 'glb') {
    const { GLTFLoader } = await import('/vendor/three/loaders/GLTFLoader.js');
    return (await new GLTFLoader().loadAsync(url)).scene;
  }
  const gray = new THREE.MeshStandardMaterial({ color: '#a9a498', roughness: .85, side: THREE.DoubleSide });
  if (ext === 'stl') {
    const { STLLoader } = await import('/vendor/three/loaders/STLLoader.js');
    return new THREE.Mesh(await new STLLoader().loadAsync(url), gray).rotateX(-Math.PI / 2); // STL is usually z-up
  }
  const { OBJLoader } = await import('/vendor/three/loaders/OBJLoader.js');
  const o = await new OBJLoader().loadAsync(url);
  o.traverse(m => { if (m.isMesh) m.material = gray; });
  return o;
}

/** Read-only model inside a topic. */
export function mountEmbed(el, parts) {
  const stage = new Stage(el, { zoom: false });
  const show = cut => {
    stage.content.clear();
    stage.content.add(buildModel(parts.filter(p => visibleAt(p, cut))));
    stage.redraw();
  };
  show(0);
  stage.fit();
  return { stage, show, destroy: () => stage.destroy() };
}

let thumbs;
/** Renders an object to an image URL, reusing one small canvas. */
export function thumbnail(object) {
  if (!thumbs) {
    thumbs = { renderer: newRenderer(), scene: newScene(), camera: new THREE.PerspectiveCamera(35, 4 / 3, .05, 500) };
    thumbs.renderer.setSize(480, 360);
    thumbs.scene.background.set('#31322d');
  }
  const { renderer, scene, camera } = thumbs;
  scene.add(object);
  frame(object, camera, scene);
  renderer.render(scene, camera);
  scene.remove(object);
  return renderer.domElement.toDataURL('image/webp', .85);
}

export async function exportGlb(parts, options) {
  const { GLTFExporter } = await import('/vendor/three/exporters/GLTFExporter.js');
  const g = buildModel(parts, options), lines = [];
  g.traverse(o => { if (o.isLineSegments) lines.push(o); });
  lines.forEach(l => l.removeFromParent());
  return new Blob([await new GLTFExporter().parseAsync(g, { binary: true })], { type: 'model/gltf-binary' });
}
