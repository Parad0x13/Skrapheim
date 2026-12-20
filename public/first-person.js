// First person view: walk around the build on foot, and build with the hammer and the building plan.
import * as THREE from 'three';
import { BODY, DOOR, FAR, aimAt, bare, inTheWay, flyStep, hatchAt, swingAt, swungOpen, tooHigh, walkStep, worldOf } from '/walk.js';
import { GRADES, PIECES, deployAt, isHatch, facing as turnTo } from '/model-snap.js';
import { foldHatch, swingDoor } from '/model-stage.js';
import { sand } from '/model-assets.js';
import { HORIZON, makeSky } from '/sky.js';
import { openWheel } from '/wheel.js';

const SAND = new THREE.Color(1.17, 1.16, 1.09); // brings the texture to the colour the ground has in a screenshot of the game
const TURN = .00165 / 100, REACH = 3;
/** What is in slots 1 to 6. null: empty. */
const HAMMER = { name: 'Hammer', icon: 'hammer' }, PLAN = { name: 'Building plan', icon: 'building.planner' };
// what the Tab menu offers, and the hotbar until the user changes it
const ITEMS = [...[['wood', 'Wooden door', 'door.hinged.wood'], ['metal', 'Sheet metal door', 'door.hinged.metal'], ['armored', 'Armored door', 'door.hinged.toptier']].map(([grade, name, icon]) => ({ name, icon, type: 'door', grade })),
  ...[['wood', 'Wooden double door', 'door.double.hinged.wood'], ['metal', 'Sheet metal double door', 'door.double.hinged.metal'], ['armored', 'Armored double door', 'door.double.hinged.toptier']].map(([grade, name, icon]) => ({ name, icon, type: 'door.double', grade })),
  ...[['wood', 'Wooden window bars', 'wall.window.bars.wood'], ['metal', 'Metal window bars', 'wall.window.bars.metal'], ['armored', 'Armored window bars', 'wall.window.bars.toptier']].map(([grade, name, icon]) => ({ name, icon, type: 'bars', grade })),
  ...[['h', 'Horizontal embrasure', 'a'], ['v', 'Vertical embrasure', 'b']].map(([way, name, icon]) => ({ name, icon: `shutter.metal.embrasure.${icon}`, type: `embrasure.${way}`, grade: 'metal' })),
  ...[['metal', 'Ladder hatch', ''], ['armored', 'Armored ladder hatch', '.toptier']].flatMap(([grade, name, end]) => [{ name, icon: `floor.ladder.hatch${end}`, type: 'hatch', grade }, { name: name.replace('ladder', 'triangle ladder').replace('Ladder', 'Triangle ladder'), icon: `floor.triangle.ladder.hatch${end}`, type: 'hatch.triangle', grade }]),
  ...['cupboard', 'box.large', 'box.small', 'furnace', 'autoturret', 'guntrap', 'sleepingbag'].map(type => ({ name: PIECES[type].name, icon: PIECES[type].icon, type })), HAMMER, PLAN];
const BAG = 'walk-slots', HOTBAR = [null, null, null, null, HAMMER, PLAN];
// ---------- settings, kept in this browser ----------
const KEPT = 'walk-settings', settings = { look: 80, circle: 100, full: true }; // mouse sensitivity in percent, for looking around and in the round menus; full: fill the screen
try { const old = JSON.parse(localStorage.getItem(KEPT)); for (const k in settings) if (old?.[k] >= 10 && old[k] <= 200) settings[k] = Number(old[k]); if (old?.full === false) settings.full = false; } catch { /* starts with the usual ones */ }
const keep = () => { try { localStorage.setItem(KEPT, JSON.stringify(settings)); } catch { /* lasts until the page closes */ } };
/** The desert floor. Lambert shading is lighter work than what the pieces use, and sand does not shine anyway. */
function desert() {
  const shape = new THREE.CircleGeometry(400, 48), at = shape.getAttribute('position'), uv = shape.getAttribute('uv');
  if (sand) for (let i = 0; i < at.count; i++) uv.setXY(i, at.getX(i) / sand.tile, at.getY(i) / sand.tile);
  return new THREE.Mesh(shape, new THREE.MeshLambertMaterial(sand ? { map: sand.map, normalMap: sand.normalMap, color: SAND, normalScale: new THREE.Vector2(2, 2) } : { color: '#b3a68a' }));
}
/**
 * stage: from model-stage.js. host: the element around its canvas. pieces(): the visible parts as [{ part, object }].
 * build: what the tools do, from the editor: spots(type, turns), blocked(part) a reason or '', draw(part, look, open), xray() to see through walls or not, hits() to go through the collision views, place(part),
 * plan(current, choose) and hammer(part) the wheels' items, remove(part), name(), save(name, replace), list(), load(id), about(part) a line on a piece, health(part) { stable, health } for the bar above it.
 * from: where to stand, as given to onLeave(from) when the page is left or refreshed from here.
 * onClose(): when the view goes back to normal. Returns { close, reload, drop }; call reload() when the pieces were drawn again, and drop(parts) to show parts falling that are already gone.
 */
export function openWalk(stage, host, { pieces, build, from, onLeave, onClose }) {
  const cam = stage.camera, canvas = stage.renderer.domElement, held = new Set();
  const before = { position: cam.position.clone(), quaternion: cam.quaternion.clone(), target: stage.orbit.target.clone(), fov: cam.fov, near: cam.near, far: cam.far, back: stage.scene.background };
  let list = [], world, closed = false, last = 0, frame = 0, look = null;

  // daylight and ground, so it reads as outdoors
  const { sun } = stage.scene.userData, far = new THREE.Color(HORIZON), sky = makeSky(sun.position.clone().sub(sun.target.position)), ground = desert();
  stage.scene.add(sky.mesh);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -.02;
  ground.receiveShadow = true;
  stage.scene.add(ground);
  stage.scene.background = far;
  stage.scene.fog = new THREE.Fog(far, 60, 260);

  const isOpen = part => !!part.open, moving = new Map(), standing = part => moving.has(part) ? (isHatch(part) ? bare(part) : null) : isOpen(part) ? swungOpen(part) : part; // where a door is now; one that moves is in nobody's way
  let passing = null; // a door that swung into you: it lets you through until you are clear of it
  function reload() {
    list = pieces();
    world = worldOf(list.map(({ part }) => part !== passing ? standing(part) : isHatch(part) ? bare(part) : null).filter(Boolean));
  }
  reload();
  let slot = 0, type = 'foundation', grade = 'twig' /* what new pieces are made of */, turns = 0, spots = null, ghost = null, ghostKey = '', ghostPart = null, fault = '', wheel = null, spent = false /* Ctrl was for the wheel, so it does not crouch until pressed again */, seen = null, near = false, aimed = null /* the type the spots are for */;

  /** A place on the ground in front of the build, on the side the camera is, looking at it. */
  function front() {
  const box = new THREE.Box3();
  for (const p of list) box.expandByObject(p.object);
  if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1));
  const mid = box.getCenter(new THREE.Vector3()), side = new THREE.Vector3(cam.position.x - mid.x, 0, cam.position.z - mid.z);
  if (side.lengthSq() < .01) side.set(0, 0, 1);
  const size = box.getSize(new THREE.Vector3()), start = side.normalize().multiplyScalar(Math.hypot(size.x, size.z) / 2 + 5).add(mid);
  return { x: start.x, z: start.z, yaw: Math.atan2(side.x, side.z) };
  }
  const { yaw: facingIt, ...place } = front(), body = { ...place, y: 0, vy: 0, low: false, ground: true };
  let yaw = facingIt, pitch = 0, eye = BODY.eye, height = 0;
  if (from) { ({ yaw, pitch, type, turns, grade = 'twig' } = from); Object.assign(body, from.body); }
  Object.assign(cam, { fov: 75, near: .05, far: 600 });
  cam.updateProjectionMatrix();
  stage.orbit.enabled = false;
  stage.walking = true;

  const hud = document.createElement('div');
  hud.className = 'walk-hud';
  hud.innerHTML = '<i class="cross"></i><div class="walk-health" hidden><span></span><span></span><i></i></div><p class="walk-note" role="status"></p><span class="walk-height"></span>'
    + `<div class="hotbar">${HOTBAR.map((s, i) => `<span data-slot="${i + 1}"></span>`).join('')}</div>`;
  const slots = [...HOTBAR], picture = s => s ? `<img src="/icons/${s.icon}.png" alt="${s.name}">` : '';
  try {
    const kept = JSON.parse(localStorage.getItem(BAG)), first = JSON.parse(localStorage.getItem('walk-hotbar')); // the second is from when slots 5 and 6 were fixed
    slots.forEach((_, i) => { const icon = kept ? kept[i] : first?.[i], item = ITEMS.find(t => t.icon === icon) ?? null; if (kept || item) slots[i] = item; });
  } catch { /* starts with the tools only */ }
  const hotbar = hud.querySelector('.hotbar'); // sits in the Tab menu while that is open
  const drawSlots = () => slots.forEach((s, i) => { hotbar.children[i].innerHTML = picture(s); });
  drawSlots();
  const tool = () => slots[slot - 1]?.icon;
  /** What a click would build: { type, grade }, or null. */
  const inHand = () => tool() === 'building.planner' ? { type, grade } : slots[slot - 1]?.type ? slots[slot - 1] : null;
  function select(n) {
    wheel?.close();
    slot = n;
    [...hotbar.children].forEach(s => s.classList.toggle('held', Number(s.dataset.slot) === n));
  }
  /** The grade new pieces get, shown on the building plan's slot unless it is twig. */
  function material(g) {
    grade = g;
    hotbar.querySelector('b')?.remove();
    if (g !== 'twig') hotbar.children[slots.indexOf(PLAN)]?.append(Object.assign(document.createElement('b'), { textContent: GRADES[g].name }));
  }
  material(grade);
  host.append(hud);
  host.classList.add('walking');
  const note = text => { const n = hud.querySelector('.walk-note'); if (n.textContent !== text) n.textContent = text; };

  const ray = new THREE.Raycaster();
  ray.far = REACH;
  /** What the middle of the view is on: { found, distance }, or null. */
  function facing(reach) {
    ray.far = reach;
    ray.setFromCamera(new THREE.Vector2(), cam);
    const hit = ray.intersectObjects(list.filter(p => p.object.visible).map(p => p.object), true).find(h => !h.object.isLineSegments);
    let o = hit?.object;
    while (o && !list.some(p => p.object === o)) o = o.parent;
    return hit ? { found: list.find(p => p.object === o), distance: hit.distance } : null;
  }
  /** The flecks on the piece under the hammer, by lending its meshes the materials of a marked copy. */
  let lit = null;
  function light(found) {
    if (lit?.object === found?.object) return;
    for (const [mesh, was] of lit?.meshes ?? []) mesh.material = was;
    lit = null;
    const marked = found && build.draw(found.part, 'aimed');
    if (!marked) return;
    const meshes = o => { const all = []; o.traverse(m => { if (m.isMesh) all.push(m); }); return all; }, from = meshes(marked);
    lit = { object: found.object, meshes: meshes(found.object).map((mesh, i) => [mesh, mesh.material, from[i]?.material]).filter(m => m[2]) };
    for (const [mesh, , next] of lit.meshes) mesh.material = next;
  }
  const bar = hud.querySelector('.walk-health'), heightNow = hud.querySelector('.walk-height');
  function health(found) {
    const { stable, health: points } = found ? build.health(found.part) : {};
    bar.hidden = !points;
    hud.dataset.seen = found ? build.about(found.part) : '';
    if (points) [stable == null ? '' : `${Math.round(stable * 100)}% stable`, `${points} / ${points}`].forEach((t, i) => { if (bar.children[i].textContent !== t) bar.children[i].textContent = t; });
    return !!points;
  }
  function dropGhost() { ghost?.removeFromParent(); ghost = ghostPart = null; ghostKey = fault = ''; }
  /** Moves the blue piece to where a click would build it. */
  function preview() {
    const hand = inHand();
    if (!hand || menuBox) return dropGhost(); // it stays while the wheel is open, until something else is picked
    const { type, grade } = hand;
    if (aimed !== type) { if (aimed) turns = 0; aimed = type; spots = null; }
    const item = PIECES[type].kind === 'item', dir = cam.getWorldDirection(new THREE.Vector3()).toArray(), eyes = cam.position.toArray(), hit = facing(8);
    if (!item) spots ??= build.spots(type, turns);
    const shift = held.has('ShiftLeft') || held.has('ShiftRight'), spot = item ? deployAt(type, list.map(p => p.part), eyes, dir, yaw * 180 / Math.PI + 180, hit?.found && { part: hit.found.part, distance: hit.distance }, turns, shift) : aimAt(PIECES[type], spots, eyes, dir, yaw, hit?.distance);
    if (!spot) return dropGhost();
    const { loose, rare, ways, why: bad, ...at } = spot, part = { ...at, type, ...(grade && { grade }) };
    if (ways) part.rot = turnTo(ways, dir, turns, eyes, part.pos);
    if (inTheWay(part, body)) { dropGhost(); fault = 'You are in the way'; return; } // drawn from inside, it would only fill the view
    const high = loose && tooHigh(part); // the red says enough
    const why = bad || build.blocked(part), key = JSON.stringify([part, !!why || high]);
    if (key !== ghostKey) {
      dropGhost();
      ghost = build.draw(part, why || high ? 'ghost-blocked' : 'ghost');
      if (ghost) stage.scene.add(ghost);
      ghostKey = key;
    }
    ghostPart = high ? null : part;
    fault = why;
  }
  const locked = () => document.pointerLockElement === canvas;
  function menu() {
    const plan = tool() === 'building.planner', items = plan ? build.plan(type, grade, t => { type = t; turns = 0; spots = null; }) : tool() === 'hammer' && seen ? build.hammer(seen.part) : null;
    if (!items) return;
    wheel = openWheel(host, { x: host.clientWidth / 2, y: host.clientHeight / 2, name: plan ? 'Building plan' : PIECES[seen.part.type].name, items, held: true, locked: true, pace: settings.circle / 100, onClose: () => { wheel = null; spent = ducking() && !body.low; } });
  }
  const press = e => {
    if (e.target !== canvas || !locked() || wheel) return;
    e.preventDefault();
    if (e.button === 2) menu();
    else if (e.button === 0 && ghostPart && !fault) { const part = ghostPart; dropGhost(); build.place(part); }
  };
  /** The door being looked at, unless something stands in front of it. */
  function door() {
    return near && seen && (seen.part.type.startsWith('door') || isHatch(seen.part)) ? seen : null; // an open garage door has to be aimed at too, rolled up at the top
  }
  function pose({ part, object }, angle, other) {
    if (part.type !== 'door.garage') return swingDoor(object, part, angle, other);
    light(null); // swapped for the game's rolled-up model, or back
    object.clear();
    object.add(...build.draw(part, '', !!angle).children.slice());
  }
  function swing(p, open) {
    if (moving.has(p.part)) return; // as in the game, it finishes first
    build.swing(p.part, open); // kept in the build, so it is saved with it
    if (p.part.type === 'door.garage') { pose(p, open ? DOOR.open : 0); return stand(p.part); }
    moving.set(p.part, 0);
    reload();
  }
  /** Makes a door solid where it came to rest. */
  function stand(part) {
    const now = standing(part);
    if (now && inTheWay(now, body)) passing = part; else if (passing === part) passing = null;
    reload();
  }

  function tick(now) {
    if (closed) return;
    frame = requestAnimationFrame(tick);
    const dt = last ? Math.min(now - last, 100) / 1000 : 1 / 60;
    last = now;
    const fast = held.has('ShiftLeft') || held.has('ShiftRight'), low = wheel ? body.low : ducking() && !spent; // in the wheel, Ctrl means the whole build
    if (!ducking()) spent = false;
    const ahead = (auto || held.has('KeyW')) - held.has('KeyS'), right = held.has('KeyD') - held.has('KeyA');
    const s = Math.sin(yaw), c = Math.cos(yaw);
    if (flying) { // forward is where you look; Space and Ctrl go straight up and down
      const out = Math.cos(pitch), rise = ahead * Math.sin(pitch) + held.has('Space') - low, x = right * c - ahead * s * out, z = -right * s - ahead * c * out;
      const pace = (fast || auto ? BODY.flyFast : BODY.fly) / (Math.hypot(x, rise, z) || 1);
      flyStep(body, { x: x * pace, y: rise * pace, z: z * pace }, dt);
    }
    const speed = (low || body.low ? BODY.crouch : fast || auto ? BODY.run : BODY.walk) / (Math.hypot(ahead, right) || 1);
    const want = { x: (right * c - ahead * s) * speed, z: (-right * s - ahead * c) * speed, jump: leap, low, climb: ahead * (pitch < -.6 ? -1 : 1) * BODY.climb }; // on a ladder, looking down turns forward into down
    leap = false;
    for (const [part, time] of moving) {
      const p = list.find(p => p.part === part), lid = isHatch(part) && (hatchAt(part, isOpen(part), time + dt) ?? { done: true }), { angle, other, done } = lid || swingAt(isOpen(part), time + dt, part.type === 'door.double');
      if (p) { if (lid?.parts) foldHatch(p.object, lid); else if (lid) { light(null); p.object.clear(); p.object.add(...build.draw(part, '').children.slice()); } else pose(p, angle, other); }
      if (done || !p) { moving.delete(part); stand(part); } else moving.set(part, time + dt);
    }
    if (passing) { const now = list.some(p => p.part === passing) && standing(passing); if (!now || !inTheWay(now, body)) { passing = null; reload(); } }
    const parts = Math.ceil(dt / (1 / 120));
    for (let i = 0; i < parts && !flying; i++) walkStep(body, want, world, dt / parts);
    const soft = 1 - Math.exp(-dt * 16);
    eye += ((body.low ? BODY.lowEye : BODY.eye) - eye) * soft;
    height = body.ground && Math.abs(body.y - height) < .5 ? height + (body.y - height) * soft : body.y; // no jolt on every stair
    cam.position.set(body.x, height + eye, body.z);
    cam.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    cam.updateMatrixWorld();
    wheel?.widen(ducking());
    const facingNow = wheel ? null : facing(FAR);
    for (const f of falling) {
      f.speed += 9.81 * dt;
      f.object.position.y -= f.speed * dt;
      f.time += dt;
      if (f.time > 1.5) f.object.removeFromParent();
    }
    falling = falling.filter(f => f.time <= 1.5);
    seen = facingNow?.found ?? null;
    near = facingNow?.distance <= REACH;
    look = wheel ? null : door();
    preview();
    const under = tool() === 'hammer' && !menuBox ? seen : null;
    if (!wheel) light(under);
    const told = health(under);
    note(menuBox || chatting ? '' : !locked() && !hud.dataset.free ? 'Click to look around with the mouse' : wheel ? '' : fault ? fault : under && !told ? build.about(seen.part) : '');
    hud.dataset.door = look ? (isOpen(look.part) ? 'open' : 'shut') : '';
    hud.dataset.ghostRot = ghostPart?.rot ?? '';
    const high = `Height ${Math.max(0, body.y - .1).toFixed(1)} m`; // a floor's top is 10 cm above the height it is built at, which is the one shown
    if (heightNow.textContent !== high) heightNow.textContent = high;
    hud.dataset.at = [body.x, body.y, body.z].map(v => v.toFixed(2)).join(' ');
    hud.dataset.ghost = ghostPart ? `${ghostPart.type} ${ghostPart.pos.join(' ')}` : '';
    stage.draw();
  }

  /** Captures the mouse. The browser refuses for about a second after Esc, so it tries again a few times. */
  let raw = true; // the mouse's own movement, without the jumps and the speeding up that Windows and the browser can add
  const grab = (tries = 0) => {
    const again = e => {
      if (raw && e?.name === 'NotSupportedError') { raw = false; return grab(tries); }
      if (tries > 0) setTimeout(() => { if (!closed && !menuBox && !locked()) grab(tries - 1); }, 250);
    };
    try { canvas.requestPointerLock(raw ? { unadjustedMovement: true } : undefined)?.catch?.(again); } catch (e) { again(e); }
  };
  const typing = e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'checkbox';
  const USED = /^(Key[WASDERFXC]|Digit[1-6]|Numpad[1-4]|Space|(Shift|Control)(Left|Right))$/;
  const ducking = () => held.has('ControlLeft') || held.has('ControlRight');
  /** Fills the screen with the view. Where the browser allows it, Esc still comes here instead of ending fullscreen (holding it does). */
  async function fill() {
    if (!settings.full || document.fullscreenElement || !host.requestFullscreen) return;
    try {
      await host.requestFullscreen({ navigationUI: 'hide' });
      if (closed) return unfill();
      await navigator.keyboard?.lock?.(['Escape', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyR', 'KeyF', 'KeyT', 'KeyX', 'KeyC', ...'123456'].map(k => /\d/.test(k) ? `Digit${k}` : k).concat([1, 2, 3, 4].map(n => `Numpad${n}`))); // or Ctrl+W, crouching ahead, closes the tab
    } catch { /* stays in the page */ }
  }
  function unfill() {
    navigator.keyboard?.unlock?.();
    if (document.fullscreenElement === host) document.exitFullscreen().catch(() => {});
  }
  let waiting = !!from; // after a refresh the browser only allows both once something is pressed or clicked
  const begin = () => { waiting = false; return fill().then(() => { if (!closed && !menuBox && !chatting) grab(8); }); };
  // ---------- the chat ----------
  // The page's own chat box, moved into the view meanwhile: filling the screen would leave it out.
  const chat = document.querySelector('#chat'), home = document.createComment('chat'), text = chat?.querySelector('#chat-input'), log = chat?.querySelector('#chat-log');
  let chatting = false, peekTimer = 0;
  const folded = !!log?.hidden;
  const showLog = () => { if (log.hidden) chat.querySelector('#chat-toggle').click(); };
  function dock() {
    const inside = !closed;
    if (!chat || inside === (chat.parentElement === host)) return;
    if (inside) { chat.replaceWith(home); host.append(chat); } else {
      home.replaceWith(chat);
      if (folded && !log.hidden) chat.querySelector('#chat-toggle').click();
      log.scrollTop = log.scrollHeight;
    }
  }
  function openChat() {
    if (!chat || chatting) return;
    chatting = true;
    held.clear(); // running by itself goes on meanwhile
    if (locked()) document.exitPointerLock();
    hush();
    chat.classList.add('open');
    showLog();
    log.scrollTop = log.scrollHeight;
    text.focus();
  }
  /** sent: the messages stay for a moment. Otherwise everything goes at once. */
  function closeChat({ sent = false, back = true } = {}) {
    if (!chatting) return;
    chatting = false;
    chat.classList.remove('open');
    text.blur();
    if (sent) peek(0); else hush(); // a sent message fades right away
    if (back) begin();
  }
  function hush() {
    clearTimeout(peekTimer);
    chat.classList.remove('peek', 'arriving', 'fading');
  }
  /** Shows the messages for a while without taking the keys or the mouse, and then fades them out. */
  function peek(time) {
    hush();
    showLog();
    chat.classList.add('peek');
    peekTimer = setTimeout(() => {
      chat.classList.add('fading');
      peekTimer = setTimeout(hush, 1500); // as long as the fade in style.css
    }, time);
  }
  const arrived = chat && new MutationObserver(changes => {
    const added = changes.flatMap(c => [...c.addedNodes]), m = added[0];
    if (added.length !== 1 || !m.classList?.contains('claude')) return;
    peek(Math.min(6000, 2000 + m.textContent.length * 10)); // gone again soon, as the user asked; Enter brings it back
    chat.classList.add('arriving');
    if (!chatting) log.scrollTop += m.getBoundingClientRect().top - log.getBoundingClientRect().top; // a long one is read from its start
  });
  arrived?.observe(log, { childList: true });
  const sent = () => closeChat({ sent: true });
  document.addEventListener('chat-sent', sent);
  dock();
  // ---------- the menu ----------
  let menuBox = null, menuSince = 0;
  /** The Tab menu: puts items on the free slots of the hotbar, and takes them off. */
  function openBag() {
    if (menuBox || closed) return;
    stop();
    wheel?.close();
    if (locked()) document.exitPointerLock();
    menuSince = performance.now();
    menuBox = document.createElement('div');
    menuBox.className = 'walk-menu bag';
    menuBox.setAttribute('role', 'dialog');
    menuBox.setAttribute('aria-label', 'Items');
    const panel = document.createElement('div');
    menuBox.append(panel, hotbar);
    const draw = (said = 'Drag items onto your hotbar, between its slots, or off it.') => {
      panel.innerHTML = `<div class="items">${ITEMS.map((t, i) => `<button type="button" data-add="${i}" aria-pressed="${slots.includes(t)}">${picture(t)}${t.name}</button>`).join('')}</div>
        <small role="status">${said}</small>`;
    };
    const changed = () => {
      try { localStorage.setItem(BAG, JSON.stringify(slots.map(s => s?.icon ?? null))); } catch { /* lasts until you leave */ }
      drawSlots();
      material(grade);
      draw();
    };
    /** Puts an item on slot `to`. What was there goes to the slot the item came from, or off the hotbar. to = -1 takes the item off. */
    const put = (item, to) => {
      const from = slots.indexOf(item);
      if (from >= 0) slots[from] = to >= 0 ? slots[to] : null;
      if (to >= 0) slots[to] = item;
      changed();
    };
    let drag = null, dragged = false; // { item, off: whether it came from a slot, x, y, shown }
    const slotAt = e => { const s = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-slot]'); return s && menuBox?.contains(s) ? s : null; };
    const mark = s => [...hotbar.children].forEach(b => b.classList.toggle('over', b === s));
    menuBox.addEventListener('dragstart', e => e.preventDefault()); // the browser's own picture dragging
    menuBox.addEventListener('pointerdown', e => {
      const b = e.target.closest('[data-add], [data-slot]'), item = b && (b.dataset.add ? ITEMS[b.dataset.add] : slots[b.dataset.slot - 1]);
      dragged = false;
      drag = item && e.button === 0 ? { item, off: !b.dataset.add, x: e.clientX, y: e.clientY } : null;
      if (drag) menuBox.setPointerCapture(e.pointerId); // so letting go outside the window counts too
    });
    menuBox.addEventListener('pointermove', e => {
      if (!drag || (!drag.shown && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6)) return; // a small slip is still a click
      if (!drag.shown) { menuBox.insertAdjacentHTML('beforeend', `<span class="dragged">${picture(drag.item)}</span>`); drag.shown = menuBox.lastElementChild; }
      const r = menuBox.getBoundingClientRect();
      drag.shown.style.transform = `translate(${e.clientX - r.left}px, ${e.clientY - r.top}px) translate(-50%, -50%)`;
      mark(slotAt(e));
    });
    const drop = e => {
      const d = drag;
      drag = null;
      if (!d?.shown) return;
      d.shown.remove();
      dragged = true;
      const s = e.type === 'pointerup' ? slotAt(e) : undefined;
      mark(null);
      if (s) put(d.item, s.dataset.slot - 1); else if (s === null && d.off) put(d.item, -1);
    };
    menuBox.addEventListener('pointerup', drop);
    menuBox.addEventListener('pointercancel', drop);
    menuBox.addEventListener('click', e => {
      if (dragged) { dragged = false; return; }
      const on = document.elementFromPoint(e.clientX, e.clientY), b = on?.closest('[data-add]') ?? e.target.closest('[data-add]'); // the capture sends clicks to the menu itself
      if (!b) { if (!panel.contains(on) && !hotbar.contains(on)) resume(); return; }
      const item = ITEMS[b.dataset.add];
      if (slots.includes(item)) return put(item, -1); // a second click takes it off
      const to = slot && !slots[slot - 1] ? slot - 1 : slots.indexOf(null);
      if (to < 0) draw('Your hotbar is full. Drag the item onto a slot to replace what is there.'); else put(item, to);
    });
    draw();
    host.append(menuBox);
  }
  function openMenu() {
    if (menuBox || closed) return;
    stop();
    wheel?.close();
    if (locked()) document.exitPointerLock();
    menuSince = performance.now();
    menuBox = document.createElement('div');
    menuBox.className = 'walk-menu';
    menuBox.setAttribute('role', 'dialog');
    menuBox.setAttribute('aria-label', 'Menu');
    menuBox.innerHTML = `<div><button type="button" data-menu="exit">Exit</button>
      <form><input type="text" aria-label="Build name" placeholder="Build name" maxlength="120" autocomplete="off" spellcheck="false"><button>Save</button></form>
      <button type="button" data-menu="load">Load or new</button><small data-said role="status" hidden></small>
      ${[['look', 'Mouse sensitivity'], ['circle', 'Circle menu sensitivity']].map(([k, name]) => `<label>${name} <output>${settings[k]}%</output><input type="range" data-set="${k}" min="10" max="200" step="5" value="${settings[k]}"></label>`).join('')}
      <button type="button" data-menu="full" aria-pressed="${settings.full}">Fullscreen: ${settings.full ? 'on' : 'off'}</button>
      <button type="button" data-menu="resume">Resume</button>${jumps ? `<small>${jumps} sudden mouse jump${jumps > 1 ? 's' : ''} ignored</small>` : ''}</div>`;
    const name = menuBox.querySelector('form input'), saveButton = menuBox.querySelector('form button'), said = text => { const s = menuBox?.querySelector('[data-said]'); if (s) { s.textContent = text; s.hidden = !text; } };
    let sure = false;
    const unsure = () => { sure = false; saveButton.textContent = 'Save'; };
    name.value = build.name();
    menuBox.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault();
      saveButton.disabled = true;
      const { error, taken } = await build.save(name.value, sure);
      saveButton.disabled = false;
      unsure();
      if (taken) { sure = true; saveButton.textContent = 'Replace'; }
      said(taken ? `There is already a build called "${taken}". Press Replace to write over it, or change the name.` : error ?? `Saved as "${name.value.trim()}".`);
    });
    menuBox.addEventListener('input', e => { const k = e.target.dataset.set; if (!k) { unsure(); return said(''); } settings[k] = Number(e.target.value); e.target.parentElement.querySelector('output').textContent = `${settings[k]}%`; keep(); });
    menuBox.addEventListener('click', e => { const b = e.target.closest('[data-menu]')?.dataset.menu; 
      if (b === 'resume') resume();
      else if (b === 'exit') api.close();
      else if (b === 'load') showBuilds(said);
      else if (b === 'full') {
        settings.full = !settings.full;
        keep();
        e.target.textContent = `Fullscreen: ${settings.full ? 'on' : 'off'}`;
        e.target.setAttribute('aria-pressed', settings.full);
        if (settings.full) fill(); else unfill();
      }
    });
    host.append(menuBox);
    menuBox.querySelector('[data-menu=resume]').focus({ preventScroll: true });
  }
  async function showBuilds(said) {
    let all;
    try { all = await build.list(); } catch (e) { return said(e.message); }
    if (!menuBox) return;
    const main = menuBox.firstElementChild, box = document.createElement('div'), back = document.createElement('button'), rows = document.createElement('div');
    rows.className = 'builds';
    for (const m of [{ id: 'fresh', title: 'New build', note: 'starts empty' }, ...all]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.append(m.title, Object.assign(document.createElement('small'), { textContent: [m.parts != null && `${m.parts} part${m.parts === 1 ? '' : 's'}`, m.note].filter(Boolean).join(', ') }));
      b.onclick = async () => {
        try { await build.load(m.id); } catch (e) { back.click(); return said(e.message); }
        if (closed) return;
        const { x, z, yaw: turn } = front();
        Object.assign(body, { x, z, y: 0, vy: 0, low: false, ground: true });
        yaw = turn;
        pitch = 0;
        resume();
      };
      const row = document.createElement('div'), x = document.createElement('button');
      row.append(b);
      rows.append(row);
      if (m.id === 'fresh') continue;
      x.type = 'button';
      x.className = 'x';
      x.textContent = '\u00d7';
      x.setAttribute('aria-label', `Delete ${m.title}`);
      x.onclick = () => { // asks in the same place first
        const ask = document.createElement('p'), yes = document.createElement('button'), no = document.createElement('button'), unsaved = /unsaved|goes back/.test(m.note);
        ask.append(`Delete "${m.title}"?`, Object.assign(document.createElement('small'), { textContent: m.note === 'never saved' ? 'It was never saved, so it cannot be brought back.' : `A copy of the saved build stays in data/trash.${unsaved ? ' Its unsaved changes are lost.' : ''}` }));
        yes.type = no.type = 'button';
        yes.textContent = 'Delete';
        yes.className = 'yes';
        no.textContent = 'Keep';
        no.onclick = () => { row.replaceChildren(b, x); row.classList.remove('sure'); x.focus(); };
        yes.onclick = async () => {
          yes.disabled = no.disabled = true;
          try { await build.discard(m.id); } catch (e) { if (menuBox) { back.click(); said(`Not deleted: ${e.message}`); } return; }
          if (!menuBox) return;
          main.querySelector('form input').value = build.name();
          back.click();
          showBuilds(said); // the list as it is now
        };
        const shot = Object.assign(document.createElement('img'), { alt: `${m.title}, as it looks now`, hidden: true });
        ask.prepend(shot);
        build.picture(m.id).then(src => { if (src) { shot.onload = () => { shot.hidden = false; row.scrollIntoView({ block: 'nearest' }); }; shot.src = src; } }).catch(() => { /* asks without one */ });
        row.replaceChildren(ask, yes, no);
        row.classList.add('sure');
        no.focus();
      };
      row.append(x);
    }
    back.type = 'button';
    back.textContent = 'Back';
    back.onclick = () => { box.replaceWith(main); main.querySelector('[data-menu=load]').focus(); };
    box.append(rows, back);
    main.replaceWith(box);
    (rows.querySelector('button') ?? back).focus();
  }
  function resume() {
    hud.append(hotbar);
    menuBox?.remove();
    menuBox = null;
    begin();
  }
  const down = e => {
    if (e.key === 'F5') refreshing = true;
    if (chatting && (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !text.value.trim()))) { // Enter with a text sends it, and then closes too
      e.preventDefault();
      e.stopImmediatePropagation();
      return closeChat();
    }
    if (typing(e) && !menuBox?.contains(e.target)) return; // the chat box and other text boxes keep their keys, Enter too
    if (menuBox) { // its own buttons and slider still get the key
      e.stopImmediatePropagation();
      const bag = menuBox.classList.contains('bag') && e.key === 'Tab';
      if (bag) e.preventDefault();
      if ((e.key === 'Escape' || bag) && !e.repeat && performance.now() - menuSince > 250) { e.preventDefault(); resume(); } // not the press that opened it
      return;
    }
    if (e.metaKey || e.altKey || (e.ctrlKey && /^Key[ZY]$/.test(e.code))) return; // Ctrl+Z and Ctrl+Y still undo and redo
    e.stopImmediatePropagation(); // the editor's own keys rest
    if (e.key === 'Escape') { e.preventDefault(); return wheel && !locked() ? wheel.close() : openMenu(); }
    if ((e.code === 'KeyT' || e.key === 'Enter') && chat) { e.preventDefault(); if (!e.repeat && !wheel) openChat(); return; }
    if (e.key === 'Tab') { e.preventDefault(); if (!e.repeat) openBag(); return; }
    if (!USED.test(e.code)) return;
    e.preventDefault();
    if (waiting) begin();
    if (e.code === 'KeyF') { if (!e.repeat) flying = !flying; return; }
    if (e.code === 'KeyC') { if (!e.repeat) { light(null); build.hits(); } return; }
    if (e.code === 'KeyX') { if (!e.repeat) { light(null); build.xray(); } return; }
    if (e.code === 'KeyE') { if (!e.repeat && look) swing(look, !isOpen(look.part)); return; }
    if (e.code === 'KeyR') { // as in the normal view: turns the piece in hand, or removes what the hammer points at
      if (e.repeat || wheel) return;
      if (tool() === 'hammer') { if (seen) { const { part } = seen; seen = null; build.remove(part); } }
      else { turns++; spots = null; }
      return;
    }
    if (e.code.startsWith('Numpad')) { // wood, stone, metal, armored: what new pieces are made of, whatever is in hand; it never changes a standing piece
      const g = Object.keys(GRADES)[e.code.at(-1)];
      if (!e.repeat && !wheel) material(g === grade ? 'twig' : g);
      return;
    }
    if (e.code.startsWith('Digit')) return select(Number(e.code.at(-1)));
    if (e.code === 'Space' && !e.repeat && !held.has('Space')) leap = true; // one press, one jump
    if (e.code === 'KeyW' || e.code === 'KeyS') auto = false;
    held.add(e.code);
  };
  let refreshing = false;
  const leave = () => onLeave?.({ body: { ...body, vy: 0 }, yaw, pitch, slot, type, grade, turns, flying });
  const ask = e => { if (ducking() && !refreshing) { stop(); e.preventDefault(); } }; // where Ctrl+W cannot be caught, the browser asks before it closes the tab
  const up = e => held.delete(e.code);
  const stop = () => { held.clear(); leap = auto = false; };
  /** The mouse's side button runs on by itself until W or S is pressed; pressing it again changes nothing. In a browser that button also means "back", which is stopped here. */
  const sideButton = e => {
    if (e.button !== 3) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'mousedown' && locked() && !menuBox) auto = true;
  };
  // Browsers sometimes report one big jump that the hand never made. One such event is dropped; a real flick goes on in the next.
  let pace = 0, skipped = false, jumps = 0;
  const move = e => {
    if (!locked()) return;
    const size = Math.hypot(e.movementX, e.movementY), odd = !skipped && size > 150 && size > 10 * (pace + 5);
    skipped = odd;
    if (odd) { jumps++; return; }
    pace = size;
    if (wheel) return; // the wheel has the mouse while it is open
    yaw -= e.movementX * TURN * settings.look;
    pitch = Math.max(-1.54, Math.min(1.54, pitch - e.movementY * TURN * settings.look));
  };
  // the browser itself releases the mouse on Esc, and when another window comes to the front
  let had = false;
  const lock = () => {
    if (document.pointerLockElement === canvas) { had = true; return; }
    if (chatting) { had = false; return; }
    stop();
    wheel?.close();
    if (had) openMenu();
    had = false;
  };
  let rolled = 0;
  function roll(e) { // down goes to the next slot, up to the one before, around the ends
    if ((e.ctrlKey && !ducking()) || wheel || !e.deltaY) return; // a pinch on a touchpad says Ctrl too
    e.preventDefault();
    if (rolled * e.deltaY < 0) rolled = 0;
    rolled += e.deltaMode ? Math.sign(e.deltaY) * 100 : e.deltaY; // a touchpad sends many small steps
    if (Math.abs(rolled) < 50) return;
    const by = Math.sign(rolled), n = HOTBAR.length;
    rolled = 0;
    select(slot ? (slot - 1 + by + n) % n + 1 : by > 0 ? 1 : n);
  }
  const mouse = e => {
    if (e.target !== canvas) return;
    e.stopPropagation();
    if (e.type === 'wheel') roll(e);
    if (e.type === 'contextmenu') e.preventDefault();
    if (e.type === 'pointerdown' && document.pointerLockElement !== canvas) { if (chatting) closeChat(); else if (waiting) begin(); else grab(); }
  };
  const SIDE = ['mousedown', 'mouseup', 'auxclick'];
  const MOUSE = ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'contextmenu'];
  addEventListener('keydown', down, true);
  addEventListener('keyup', up, true);
  addEventListener('blur', stop);
  addEventListener('beforeunload', ask);
  addEventListener('pagehide', leave);
  for (const t of SIDE) addEventListener(t, sideButton, true);
  document.addEventListener('mousemove', move);
  document.addEventListener('pointerlockchange', lock);
  for (const t of MOUSE) host.addEventListener(t, mouse, true);
  host.addEventListener('mousedown', press);

  let falling = [], leap = false, auto = false, flying = false; // flying: no clip
  const api = {
    at: () => ({ x: body.x, z: body.z, yaw }),
    drop(parts) {
      for (const p of parts) {
        const object = build.draw(p, '');
        if (!object) continue;
        stage.scene.add(object);
        falling.push({ object, speed: 0, time: 0 });
      }
    },
    reload() {
      spots = null;
      reload();
    },
    close() {
      if (closed) return;
      closed = true;
      cancelAnimationFrame(frame);
      wheel?.close();
      dropGhost();
      light(null);
      for (const f of falling) f.object.removeFromParent();
      host.removeEventListener('mousedown', press);
      removeEventListener('keydown', down, true);
      removeEventListener('keyup', up, true);
      removeEventListener('blur', stop);
      removeEventListener('beforeunload', ask);
      removeEventListener('pagehide', leave);
      closeChat({ back: false });
      arrived?.disconnect();
      if (chat) hush();
      document.removeEventListener('chat-sent', sent);
      dock();
      for (const t of SIDE) removeEventListener(t, sideButton, true);
      document.removeEventListener('mousemove', move);
      document.removeEventListener('pointerlockchange', lock);
      for (const t of MOUSE) host.removeEventListener(t, mouse, true);
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      unfill();
      hud.remove();
      menuBox?.remove();
      host.classList.remove('walking');
      sky.mesh.removeFromParent();
      sky.dispose();
      ground.removeFromParent();
      ground.geometry.dispose();
      ground.material.dispose();
      stage.scene.fog = null;
      stage.scene.background = before.back;
      cam.position.copy(before.position);
      cam.quaternion.copy(before.quaternion);
      Object.assign(cam, { fov: before.fov, near: before.near, far: before.far });
      cam.updateProjectionMatrix();
      stage.walking = false;
      if (!stage.dead) {
        stage.orbit.enabled = true;
        stage.orbit.target.copy(before.target);
        stage.orbit.update();
        stage.redraw();
      }
      onClose?.();
    },
  };
  document.activeElement?.blur();
  if (from) { select(from.slot); flying = from.flying; eye = body.low ? BODY.lowEye : BODY.eye; height = body.y; } else begin();
  frame = requestAnimationFrame(tick);
  return api;
}
