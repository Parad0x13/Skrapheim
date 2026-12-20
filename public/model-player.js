// Plays a build step by step over the 3D view: pieces go in and come out one at a time, without touching the model itself.
import * as THREE from 'three';
import { PIECES, stability } from '/model-snap.js';
import { buildPart, mountEmbed } from '/model-stage.js';

export const placeOf = p => JSON.stringify([p.type, p.pos, p.rot]);
const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const nameOf = p => (PIECES[p.type]?.name ?? p.type).toLowerCase();
const percent = v => `${Math.round(v * 100)}%`;
/** A model file can list its steps: { add: part }, { remove: part } or { read: part }, each with an optional note, and a title to say something else than "Place a wall". Otherwise they follow the order of its parts. */
export const stepsOf = m => m.steps?.length ? m.steps : m.parts.map(add => ({ add }));

const ICONS = {
  first: 'M12 5v14L2 12zM22 5v14L12 12z', back: 'M5 5h3v14H5zM20 5v14L9 12z', play: 'M6 4v16l14-8z', pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  next: 'M16 5h3v14h-3zM4 5v14l11-7z', last: 'M2 5v14l10-7zM12 5v14l10-7z', close: 'M6 4l6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6-6-6z',
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
const button = (name, title) => `<button type="button" data-play="${name}" title="${title}" aria-label="${title}">${icon(name)}</button>`;

/** Numbers drawn over objects. box: an element covering the view. Returns { set([{ object, text, look, low }]), draw() }. */
export function numbers(box, stage) {
  let tags = [];
  const v = new THREE.Vector3();
  return {
    set(list) {
      box.innerHTML = '';
      tags = list.map(({ object, text, look, low }) => ({
        low, at: new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()),
        el: box.appendChild(Object.assign(document.createElement('b'), { textContent: text, className: look })),
      }));
    },
    draw() {
      const canvas = stage.renderer.domElement, c = stage.camera.position;
      for (const t of tags) {
        v.copy(t.at);
        if (t.low) { // a foundation is mostly hidden, so its number goes on the side facing you
          const far = Math.hypot(c.x - v.x, c.z - v.z) || 1;
          v.set(v.x + (c.x - v.x) / far * 1.6, .2, v.z + (c.z - v.z) / far * 1.6);
        }
        v.project(stage.camera);
        t.el.hidden = v.z > 1;
        t.el.style.transform = `translate(${((v.x + 1) / 2 * canvas.clientWidth).toFixed(1)}px, ${((1 - v.y) / 2 * canvas.clientHeight).toFixed(1)}px) translate(-50%, -50%)`;
      }
    },
  };
}

/**
 * host: the element around the view. tags: from numbers(). options(): what buildPart needs for the current look.
 * asked: Set of placeOf() keys to be read: orange on their own { read } step only, and named in the text when another step changes their number. onStep(): after each change. Returns { go, next, back, play, close, redraw, list, at }.
 */
export function openPlayer(host, stage, tags, { steps, asked, options, onStep, onClose }) {
  const group = new THREE.Group(), bar = document.createElement('div');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let at = 1, timer = 0, frame = 0, closed = false;
  bar.className = 'player';
  bar.innerHTML = `<p aria-live="polite"></p><div>
    ${button('first', 'First step')}${button('back', 'Step back (Left arrow)')}${button('play', 'Play (Space)')}${button('next', 'Next step (Right arrow)')}${button('last', 'Last step')}${button('close', 'Back to editing (Esc)')}</div>`;
  host.append(bar);
  host.classList.add('playing');
  stage.content.visible = false;
  stage.scene.add(group);

  /** What stands after n steps: [{ part, step }], in the order it was placed. */
  function standing(n) {
    const up = [];
    steps.slice(0, n).forEach((s, i) => {
      if (s.add) up.push({ part: s.add, step: i + 1 });
      else if (s.remove) { const k = up.findIndex(u => placeOf(u.part) === placeOf(s.remove)); if (k >= 0) up.splice(k, 1); }
    });
    return up;
  }
  const say = (s, i) => s.title ? s.title : s.add ? `Place a ${nameOf(s.add)}` : s.remove ? `Demolish the ${nameOf(s.remove)}${numberOf(s.remove, i)}` : `Read the ${nameOf(s.read)}${numberOf(s.read, i)}`;
  const numberOf = (part, i) => { const u = standing(i).find(x => placeOf(x.part) === placeOf(part)); return u ? ` from step ${u.step}` : ''; };

  function draw(moving) {
    cancelAnimationFrame(frame);
    const s = steps[at - 1], up = standing(at), values = stability(up.map(u => u.part)), labels = [], reads = s.read && placeOf(s.read);
    let mover = null;
    group.clear();
    const put = (part, look, text) => {
      const o = buildPart(part, { ...options(), look, parts: up.map(u => u.part) });
      if (!o) return null;
      group.add(o);
      o.updateMatrixWorld(true);
      labels.push({ object: o, text, look: look === 'ghost-blocked' ? 'gone' : look, low: !!PIECES[part.type].base });
      return o;
    };
    up.forEach((u, i) => {
      const fresh = s.add && i === up.length - 1, key = placeOf(u.part);
      const o = put(u.part, fresh ? 'new' : key === reads ? 'asked' : '', u.step);
      if (fresh) mover = o;
    });
    if (s.remove) mover = put(s.remove, 'ghost-blocked', 'X');
    tags.set(options().order ? labels : []);
    const lines = [`<strong>Step ${at} of ${steps.length}: ${esc(say(s, at - 1))}</strong>`];
    if (s.note) lines.push(esc(s.note));
    const was = standing(at - 1), before = stability(was.map(u => u.part)), moved = u => { const k = was.findIndex(w => w.step === u.step); return k >= 0 && percent(before[k]) !== percent(u.v); };
    const shown = up.map((u, i) => ({ ...u, v: values[i], key: placeOf(u.part) })).filter(u => u.v != null && (s.add === u.part || reads === u.key || (!reads && asked.has(u.key) && moved(u))));
    for (const u of shown) lines.push(`The editor gives the ${nameOf(u.part)}${s.add === u.part ? '' : ` from step ${u.step}`} <b>${percent(u.v)}</b>.`);
    bar.querySelector('p').innerHTML = lines.join(' ');
    for (const [name, off] of [['first', at === 1], ['back', at === 1], ['next', at === steps.length], ['last', at === steps.length]]) bar.querySelector(`[data-play=${name}]`).disabled = off;
    const toggle = bar.querySelector('[data-play=play]'), title = timer ? 'Pause (Space)' : 'Play (Space)';
    if (toggle.title !== title) { toggle.innerHTML = icon(timer ? 'pause' : 'play'); toggle.title = title; toggle.ariaLabel = title; }
    if (mover && moving && !still) {
      const home = mover.position.y, start = performance.now();
      const slide = now => {
        const t = Math.min(1, (now - start) / 380);
        mover.position.y = home + 1.4 * (s.remove ? t * t : (1 - t) ** 3);
        mover.visible = !s.remove || t < 1;
        stage.redraw();
        if (t < 1 && !closed) frame = requestAnimationFrame(slide);
        else if (s.remove) { mover.position.y = home; mover.visible = true; stage.redraw(); }
      };
      slide(start);
    }
    stage.redraw();
    onStep?.();
  }
  function pause() { clearInterval(timer); timer = 0; }
  const api = {
    get at() { return at; },
    list: () => steps.map((s, i) => `${say(s, i)}`),
    go(n, keep) { if (!keep) pause(); const was = at; at = Math.max(1, Math.min(steps.length, n)); draw(at !== was); },
    next: () => api.go(at + 1),
    back: () => api.go(at - 1),
    play() {
      if (timer) { pause(); return draw(); }
      if (at === steps.length) at = 0;
      timer = setInterval(() => { if (at >= steps.length) { pause(); draw(); } else api.go(at + 1, true); }, 1400);
      api.go(at + 1, true);
    },
    redraw: () => draw(),
    close() {
      if (closed) return;
      closed = true;
      pause();
      cancelAnimationFrame(frame);
      group.removeFromParent();
      stage.content.visible = true;
      host.classList.remove('playing');
      bar.remove();
      onClose?.();
    },
  };
  bar.addEventListener('click', e => {
    const b = e.target.closest('[data-play]');
    if (!b || b.disabled) return;
    e.stopPropagation();
    ({ first: () => api.go(1), last: () => api.go(steps.length) }[b.dataset.play] ?? api[b.dataset.play])();
  });
  draw(true);
  return api;
}

/** A model in a topic that can be played but not edited. */
export function mountSteps(el, model) {
  const room = el.appendChild(Object.assign(document.createElement('div'), { className: 'embed-view' })); // above the controls, so they never cover the build
  const box = room.appendChild(Object.assign(document.createElement('div'), { className: 'numbers' }));
  const view = mountEmbed(room, model.parts), tags = numbers(box, view.stage);
  view.stage.afterDraw = tags.draw;
  const asked = new Set((model.highlight ?? []).map(i => placeOf(model.parts[i])));
  const player = openPlayer(el, view.stage, tags, { steps: stepsOf(model), asked, options: () => ({ order: false }) });
  return { destroy() { player.close(); view.destroy(); } };
}
