// A round menu like the game's: pie slices around a centre that describes the slice under the pointer.
const NS = 'http://www.w3.org/2000/svg';
const make = (tag, attrs = {}, parent) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent?.append(el);
  return el;
};
const R = 100, HOLE = 65.4, MIDDLE = 83, OFFSET = 5.8 * Math.PI / 180; // measured from a screenshot of the game's wheel
let count = 0;

/**
 * Covers host with the wheel. items: [{ label, text?, cost?: [line], icon?, off?, on?, run, whole? }].
 * whole(): what replaces those fields while Ctrl is held.
 * off is the reason a slice cannot be used; on marks the current one.
 * held: the right button is down. A left click picks whatever is highlighted, and letting go closes the wheel without a change.
 * locked: the mouse is captured, so a drawn pointer moves instead, the slice nearest to it lights up, and the left click comes from anywhere. pace: how fast it moves.
 * Returns { close, widen(held) }; call widen when the keys do not reach the wheel.
 */
export function openWheel(host, { x, y, name, items, held, locked, pace = 1, onClose }) {
  const tall = host.clientHeight, full = tall * .675 * 1.03; // the ring is 67.5% of the view's height in the game, and the drawing has a 3% margin
  const size = Math.min(host.clientWidth - 12, Math.max(full, Math.min(360, tall * .86))), id = `wheel-${++count}`;
  const box = document.createElement('div'), ring = document.createElement('div'), centre = document.createElement('div');
  box.className = 'wheel';
  ring.className = 'wheel-ring';
  centre.className = 'wheel-centre';
  box.setAttribute('role', 'menu');
  box.setAttribute('aria-label', name);
  box.style.setProperty('--size', `${size}px`);
  ring.style.width = ring.style.height = `${size}px`;
  // like the game it sits in the middle, leaning towards the pointer when there is room
  const lean = (p, all) => Math.max(6, Math.min(all - size - 6, p - size / 2));
  ring.style.left = `${lean(x, host.clientWidth)}px`;
  ring.style.top = `${lean(y, host.clientHeight)}px`;
  const svg = make('svg', { viewBox: '-103 -103 206 206' });
  const tint = (key, color) => {
    const f = make('filter', { id: `${id}-${key}`, 'color-interpolation-filters': 'sRGB' }, svg);
    make('feFlood', { 'flood-color': color }, f);
    make('feComposite', { in2: 'SourceAlpha', operator: 'in' }, f);
  };
  tint('red', '#cd412b');
  tint('cream', '#f7ebe1');
  ring.append(svg, centre);
  box.append(ring);
  const step = 2 * Math.PI / items.length, at = (r, a) => `${(Math.sin(a) * r).toFixed(2)} ${(-Math.cos(a) * r).toFixed(2)}`;
  const shape = (a, b, inner, outer) => { const big = b - a > Math.PI ? 1 : 0; return `M${at(outer, a)}A${outer} ${outer} 0 ${big} 1 ${at(outer, b)}L${at(inner, b)}A${inner} ${inner} 0 ${big} 0 ${at(inner, a)}Z`; };
  const angle = i => i * step + (items.length > 8 ? OFFSET : 0);
  const slices = items.map((it, i) => {
    const mid = angle(i), g = make('g', { role: 'menuitem', tabindex: -1, 'aria-label': it.label, 'aria-disabled': !!it.off }, svg);
    make('path', { d: shape(mid - step / 2 - .004, mid + step / 2 + .004, HOLE, R) }, g);
    make('path', { class: 'bold', d: shape(mid - step * .56, mid + step * .56, HOLE + 1.8, R + 2.8) }, g);
    const w = Math.min(24, 2 * MIDDLE * Math.sin(Math.min(step, 1) / 2) * .8), cx = Math.sin(mid) * MIDDLE, cy = -Math.cos(mid) * MIDDLE;
    if (it.icon) make('image', { href: it.icon, x: cx - w / 2, y: cy - w / 2, width: w, height: w, filter: `url(#${id}-red)` }, g);
    else make('text', { x: cx, y: cy + 2, 'text-anchor': 'middle' }, g).textContent = it.label;
    return g;
  });
  let current = -1, wide = false;
  const wholes = new Map();
  const itemAt = i => {
    const it = items[i];
    if (!wide || !it?.whole) return it;
    if (!wholes.has(i)) wholes.set(i, { ...it, ...it.whole() });
    return wholes.get(i);
  };
  function widen(held) {
    if (wide === !!held) return;
    wide = !!held;
    centre.innerHTML = ''; // described again
    show(current);
  }
  function show(i) {
    if (i < 0) i = items.findIndex(n => n.on); // over the middle, the current piece is described
    if (i === current && centre.firstChild) return;
    current = i;
    slices.forEach((g, n) => {
      g.classList.toggle('hot', n === i);
      g.querySelector('image')?.setAttribute('filter', `url(#${id}-${n === i ? 'cream' : 'red'})`);
    });
    if (i >= 0) svg.append(slices[i]); // the chosen slice is drawn over its neighbours
    const it = itemAt(i);
    centre.innerHTML = '';
    if (it?.icon) centre.append(Object.assign(document.createElement('img'), { src: it.icon, alt: '' }));
    for (const [tag, text] of [['strong', it?.label ?? name], ['span', it?.off || it?.text], ['small', it?.cost && it.cost.join(', ')]])
      if (text) centre.append(Object.assign(document.createElement(tag), { textContent: text }));
  }
  function pick(i) {
    const it = itemAt(i);
    if (!it || it.off) return;
    close();
    it.run();
  }
  // which slice the pointer is in; while the button is held only the direction counts, as in the game
  const indexOf = e => {
    const b = ring.getBoundingClientRect(), dx = e.clientX - b.left - b.width / 2, dy = e.clientY - b.top - b.height / 2, far = Math.hypot(dx, dy) / (size / 206);
    if (far < HOLE || (far > R + 3 && !held)) return -1;
    return Math.round(((Math.atan2(dx, -dy) - angle(0)) / step + items.length * 2)) % items.length;
  };
  box.addEventListener('pointermove', e => show(indexOf(e)));
  box.addEventListener('click', e => { widen(e.ctrlKey); const i = indexOf(e); if (i >= 0) pick(i); else close(); });
  box.addEventListener('contextmenu', e => e.preventDefault());
  box.addEventListener('pointerdown', e => { if (e.button === 2) close(); });
  let dx = 0, dy = 0;
  const pointer = locked && make('svg', { class: 'wheel-pointer', viewBox: '0 0 12 19' }, box);
  if (pointer) {
    make('path', { d: 'M.7.9V16l3.6-3.5 2.2 5.3 2.3-1-2.2-5.2h4.9z' }, pointer);
    pointer.style.left = `${parseFloat(ring.style.left) + size / 2}px`;
    pointer.style.top = `${parseFloat(ring.style.top) + size / 2}px`;
  }
  const steer = e => { // while captured the real pointer has no place, only movement
    dx += e.movementX * pace;
    dy += e.movementY * pace;
    const far = Math.hypot(dx, dy), most = size / 2; // as far as the ring reaches
    if (far > most) { dx *= most / far; dy *= most / far; }
    pointer.style.transform = `translate(${dx}px, ${dy}px)`;
    if (far > size * .04) show(Math.round((Math.atan2(dx, -dy) - angle(0)) / step + items.length * 2) % items.length);
  };
  const travel = e => locked ? steer(e) : show(indexOf(e)); // on the window, so the highlight keeps up outside the view too
  // mouse events, because a second button pressed while one is down sends no pointerdown
  const release = e => { if (e.button === 2) close(); };
  const choose = e => {
    if (e.button !== 0) return;
    if (!locked && !box.contains(e.target)) return close();
    e.preventDefault();
    if (!locked) widen(e.ctrlKey);
    else e.stopImmediatePropagation(); // this click is not also a click on the build
    pick(current);
  };
  if (held) { addEventListener(locked ? 'mousemove' : 'pointermove', travel); addEventListener('mouseup', release); addEventListener('mousedown', choose, true); }
  const lift = e => { if (e.key === 'Control') widen(false); };
  const keys = e => {
    e.stopPropagation(); // the editor's shortcuts wait while the menu is open
    if (e.key === 'Control') return widen(true);
    const turn = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (turn) { e.preventDefault(); show(((current < 0 ? (turn > 0 ? -1 : 0) : current) + turn + items.length) % items.length); slices[current].focus(); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(current); }
    else if (e.key === 'Escape') close();
  };
  addEventListener('keyup', lift, true);
  addEventListener('keydown', keys, true); // on the window, because the opening click moves focus away
  const outside = e => { if (!box.contains(e.target)) close(); };
  let open = true;
  function close() {
    if (!open) return;
    open = false;
    removeEventListener('pointerdown', outside, true);
    removeEventListener('keydown', keys, true);
    removeEventListener('keyup', lift, true);
    removeEventListener(locked ? 'mousemove' : 'pointermove', travel);
    removeEventListener('mouseup', release);
    removeEventListener('mousedown', choose, true);
    box.remove();
    onClose?.();
  }
  if (!locked) addEventListener('pointerdown', outside, true);
  show(-1);
  host.append(box);
  box.tabIndex = -1;
  box.focus({ preventScroll: true });
  return { close, widen };
}
