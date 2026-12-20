const $ = s => document.querySelector(s);
const token = $('meta[name=token]').content;
const view = $('#view');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = key => `/icons/${encodeURIComponent(key)}.png`;

async function api(url, body) {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-token': token, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error || `Server answered ${res.status}`);
  return out;
}

// ---------- small, safe markdown (everything is escaped first) ----------
function inline(s) {
  const codes = [];
  return esc(s)
    .replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|#[\w./-]+)\)/g, (_, t, u) =>
      u[0] === '#' ? `<a href="${u}">${t}</a>` : `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
}
function table(head, rows, align = []) {
  const cell = (tag, c, i) => `<${tag}${align[i] === 'right' ? ' class="num"' : ''}>${inline(c)}</${tag}>`;
  return `<div class="scroll" tabindex="0"><table><thead><tr>${head.map((c, i) => cell('th', c, i)).join('')}</tr></thead><tbody>${
    rows.map(r => `<tr>${r.map((c, i) => cell('td', c, i)).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function markdown(src) {
  const lines = String(src ?? '').replace(/\r/g, '').split('\n');
  const out = [];
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  const li = /^\s*(?:[-*]|\d+[.)])\s+/;
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if (l.startsWith('```')) {
      const code = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i]);
      i++;
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
    } else if (/^#{1,4}\s/.test(l)) {
      out.push(`<h3>${inline(l.replace(/^#+\s*/, ''))}</h3>`); i++;
    } else if (l.includes('|') && /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(lines[i + 1] ?? '') && lines[i + 1].includes('|')) {
      const head = cells(l), align = cells(lines[i + 1]).map(c => c.endsWith(':') ? 'right' : '');
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
      out.push(table(head, rows, align));
    } else if (li.test(l)) {
      const tag = /^\s*\d/.test(l) ? 'ol' : 'ul', rows = [];
      for (; i < lines.length && lines[i].trim(); i++) {
        if (li.test(lines[i])) rows.push(lines[i].replace(li, '')); else rows[rows.length - 1] += ' ' + lines[i].trim();
      }
      out.push(`<${tag}>${rows.map(r => `<li>${inline(r)}</li>`).join('')}</${tag}>`);
    } else {
      const para = [];
      for (; i < lines.length && lines[i].trim() && !lines[i].startsWith('```') && !(para.length && li.test(lines[i])); i++) para.push(lines[i]);
      out.push(`<p>${inline(para.join('\n')).replace(/\n/g, '<br>')}</p>`);
    }
  }
  return out.join('');
}

// ---------- topic blocks: a topic file is a list of these ----------
const heading = b => b.title ? `<h2>${esc(b.title)}</h2>` : '';
const gradeDetail = g => `<h3>${esc(g.name)}</h3><p>${inline(g.note)}</p><dl>${
  Object.entries(g.facts).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
const BLOCKS = {
  text: b => heading(b) + markdown(b.md),
  callout: b => `<div class="callout">${heading(b)}${markdown(b.md)}</div>`,
  // svg comes only from topic files on this machine
  figure: b => `${heading(b)}<figure class="figure">${b.svg}<figcaption>${inline(b.caption)}</figcaption></figure>`,
  table: b => heading(b) + (b.md ? markdown(b.md) : '') + table(b.head, b.rows, b.align),
  grades: (b, n) => {
    const max = Math.max(...b.grades.map(g => g.hp));
    return `${heading(b)}${b.md ? markdown(b.md) : ''}<div class="grades" data-block="${n}"><div class="grade-list">${b.grades.map((g, i) => `
      <button type="button" class="grade" data-grade="${i}" aria-pressed="${i === (b.start ?? 0)}">
        <img src="${icon(g.icon)}" alt=""><span class="line"><span>${esc(g.name)}</span><span>${g.hp.toLocaleString()} HP</span></span>
        <span class="bar"><i style="width:${g.hp / max * 100}%"></i></span></button>`).join('')}
      </div><div class="grade-detail" aria-live="polite">${gradeDetail(b.grades[b.start ?? 0])}</div></div>`;
  },
  items: b => `${heading(b)}${b.md ? markdown(b.md) : ''}<div class="slots">${b.keys.map(k =>
    `<a class="slot" href="#item/${encodeURIComponent(k)}" title="${esc(k)}"><img src="${icon(k)}" alt="${esc(k)}"></a>`).join('')}</div>`,
  asks: b => `${heading(b)}<div class="asks">${b.asks.map(a => `<button type="button" class="ask" data-ask="${esc(a)}">${esc(a)}</button>`).join('')}</div>`,
  model: b => `${heading(b)}${b.md ? markdown(b.md) : ''}<div class="embed" data-embed="${esc(b.model)}"${b.play ? ' data-steps' : ''}></div>
    <div class="embed-bar">${b.play ? '' : '<label>Show <select data-embed-cut disabled></select></label>'}<a href="#model/${encodeURIComponent(b.model)}">Open in the model editor</a>
    <span class="note">${inline(b.caption || 'Drag to move, right-drag to look around.')}</span></div>`,
  sources: b => `<div class="sources"><h3>${esc(b.title || 'Sources')}</h3>${markdown(b.md)}</div>`,
};

// ---------- views ----------
let itemData;
const loadItems = () => itemData ??= api('/api/items').catch(e => { itemData = undefined; throw e; });
let current = { label: 'Topics', topic: null };

async function showTopics() {
  const topics = await api('/api/topics');
  return {
    label: 'Topics list', nav: 'topic',
    html: `<h1>Topics</h1><p class="lede">Each topic is something we have researched or tested. Ask in the chat below and new ones appear here.</p>
    <div class="topic-list">${topics.map(t => `<a class="topic-row" href="#topic/${encodeURIComponent(t.id)}">
      <img src="${icon(t.icon || 'note')}" alt=""><div><h2>${esc(t.title)}</h2><p>${esc(t.error || t.summary)}</p></div></a>`).join('') || '<p class="note">No topics yet.</p>'}</div>`,
  };
}
async function showTopic(id) {
  const t = (await api('/api/topics')).find(x => x.id === id);
  if (!t) return { label: 'Topics', nav: 'topic', html: `<h1>Topic not found</h1><p><a href="#topics">Back to all topics</a></p>` };
  if (t.error) return { label: t.title, nav: 'topic', html: `<h1>${esc(t.title)}</h1><p class="error">${esc(t.error)}</p>` };
  return {
    label: `Topic: ${t.title}`, nav: 'topic', topic: t,
    html: `<article><h1>${esc(t.title)}</h1><p class="lede">${inline(t.summary)}</p>${t.blocks.map((b, n) =>
      `<section class="block">${BLOCKS[b.type] ? BLOCKS[b.type](b, n) : `<p class="error">Unknown block type: ${esc(b.type)}</p>`}</section>`).join('')}</article>`,
  };
}

const filter = { q: '', cat: 'All' };
async function showItems(key) {
  const { items, error } = await loadItems();
  if (error) return { label: 'Items', nav: 'item', html: `<h1>Items</h1><p class="error">${esc(error)}</p>` };
  const pick = items.find(i => i.key === key);
  const cats = ['All', ...new Set(items.map(i => i.cat))].sort((a, b) => a === 'All' ? -1 : b === 'All' ? 1 : a.localeCompare(b));
  return {
    label: pick ? `Item: ${pick.name} (${pick.key})` : 'Items', nav: 'item', items: true,
    html: `<h1>Items</h1><p class="lede">Every item in your installed copy of Rust, read from the game files. The number on a slot is its stack size.</p>
    <div class="filters"><input type="search" id="q" placeholder="Search items" aria-label="Search items" value="${esc(filter.q)}">
    ${cats.map(c => `<button type="button" data-cat="${esc(c)}" aria-pressed="${c === filter.cat}">${esc(c)}</button>`).join('')}</div>
    <p class="note" id="count" aria-live="polite"></p>
    <div class="items-layout"><div class="slots" id="slots"></div><aside class="detail" id="detail">${itemDetail(pick)}</aside></div>`,
  };
}
function itemDetail(i) {
  if (!i) return '<p class="note">Select an item to see its values.</p>';
  const rows = [['Category', i.cat], ['Stack size', i.stack.toLocaleString()], ['Rarity', i.rarity === 'VeryRare' ? 'Very rare' : i.rarity],
    ['Condition', i.hp ?? 'Does not wear out'], ...(i.hp ? [['Repairable', i.repair ? 'Yes' : 'No']] : []), ['Has skins', i.skins ? 'Yes' : 'No']];
  return `<img src="${icon(i.key)}" alt=""><h2>${esc(i.name)}</h2><p>${esc(i.desc)}</p>
    <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <p class="note">Short name <code>${esc(i.key)}</code></p>
    <button type="button" class="ask" data-ask="Tell me about the ${esc(i.name)}: what it's for, how to get it, and when it's worth using.">Ask Claude about this</button>`;
}
async function fillSlots() {
  const { items } = await loadItems();
  const slots = $('#slots');
  if (!slots) return;
  const q = filter.q.trim().toLowerCase();
  const list = items.filter(i => (filter.cat === 'All' || i.cat === filter.cat) && (!q || i.name.toLowerCase().includes(q) || i.key.includes(q)));
  $('#count').textContent = list.length ? `${list.length.toLocaleString()} items` : 'No items match. Try a shorter search or the All category.';
  const sel = decodeURIComponent(location.hash.split('/')[1] || '');
  slots.innerHTML = list.map(i => `<button type="button" class="slot" data-item="${esc(i.key)}" title="${esc(i.name)}" aria-label="${esc(i.name)}" aria-pressed="${i.key === sel}">
    <img src="${icon(i.key)}" alt="" loading="lazy">${i.stack > 1 ? `<span>x${i.stack.toLocaleString()}</span>` : ''}</button>`).join('');
}

async function showTests() {
  const tests = await api('/api/tests');
  return {
    label: 'Tests', nav: 'test',
    html: `<h1>Tests</h1><p class="lede">Questions we settle in the game instead of trusting a guide. Run the steps, then tell me what you saw in the chat.</p>
    ${tests.map(t => t.error ? `<p class="error">${esc(t.error)}</p>` : `<section class="test"><span class="state ${t.result ? 'done' : ''}">${t.result ? 'Result recorded' : 'Not run yet'}</span>
      <h2>${esc(t.title)}</h2>${markdown(t.md)}${t.result ? `<h3>Result</h3>${markdown(t.result)}`
      : `<button type="button" class="ask" data-ask="Result for the test &quot;${esc(t.title)}&quot;: ">Report a result</button>`}</section>`).join('') || '<p class="note">No tests yet.</p>'}`,
  };
}

// ---------- 3D models (the 3D code loads only when it is needed) ----------
const stageCode = () => import('/model-stage.js'), editorCode = () => import('/model-editor.js');
async function showModels() {
  const [models, files] = await Promise.all([api('/api/models'), api('/api/model-files')]);
  const card = (href, title, note, key) => `<a class="model-card" href="${href}"><span class="thumb" data-thumb="${esc(key)}"></span><h3>${esc(title)}</h3><p>${esc(note)}</p></a>`;
  return {
    label: 'Models list', nav: 'model',
    html: `<h1>Models</h1><p class="lede">Build bases and shapes in 3D, or open a model file. Ask in the chat and I can build one for you.</p>
    <div class="asks"><a class="primary" href="#model/new" data-fresh>New model</a>
      <label class="ask">Open a .glb, .obj or .stl file<input type="file" id="model-file" accept=".glb,.obj,.stl"></label></div>
    <p class="error" id="model-error" role="alert"></p>
    <div class="model-grid">${models.filter(m => m.id !== 'live-build').map(m => card(`#model/${encodeURIComponent(m.id)}`, m.title, m.error || m.summary || `${m.parts.length} parts`, `m:${m.id}`)).join('')}
    ${files.map(f => card(`#model-file/${encodeURIComponent(f.file)}`, f.file, `${(f.bytes / 1048576).toFixed(1)} MB file`, `f:${f.file}`)).join('')}</div>`,
    async mount(root, alive) {
      const { buildModel, loadFile, thumbnail, freeObject } = await stageCode();
      for (const el of root.querySelectorAll('[data-thumb]')) {
        if (!alive()) return;
        const key = el.dataset.thumb, id = key.slice(2), m = key[0] === 'm' && models.find(x => x.id === id);
        if (m && (m.error || !m.parts.length)) continue;
        try {
          const o = m ? buildModel(m.parts) : await loadFile(id);
          el.innerHTML = `<img src="${thumbnail(o)}" alt="">`;
          if (!m) freeObject(o);
        } catch { el.textContent = 'No preview'; }
        await new Promise(r => setTimeout(r)); // keep the page responsive
      }
    },
  };
}
async function uploadModel(file) {
  const err = $('#model-error');
  err.textContent = '';
  try {
    const res = await fetch(`/api/model-files?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'x-token': token }, body: file });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error);
    location.hash = `model-file/${encodeURIComponent(out.file)}`;
  } catch (e) { err.textContent = `Could not open ${file.name}: ${e.message}`; }
}
const toModels = () => { location.hash = 'models'; };
let freshModel = false; // "New model" was clicked, as opposed to reloading the page
async function showModel(id) {
  const m = id === 'new' ? { title: 'Untitled model', summary: '', parts: [] } : (await api('/api/models')).find(x => x.id === id);
  if (!m || m.error) return { label: 'Models', nav: 'model', html: `<h1>${m ? esc(m.title) : 'Model not found'}</h1><p class="error">${esc(m?.error)}</p><p><a href="#models">Back to all models</a></p>` };
  return {
    label: `Model: ${m.title}`, nav: 'model', full: true, html: '',
    async mount(root, alive) {
      const { mountEditor } = await editorCode();
      const fresh = id === 'new' && freshModel;
      freshModel = false;
      if (alive()) return mountEditor(root, m, {
        api, fresh, onDeleted: toModels, onLabel: l => { this.label = l; },
        onSaved: s => { if (s.first) history.replaceState(null, '', `#model/${s.id}`); }, // same view, so no reload
      });
    },
  };
}
const showFile = file => ({
  label: `Model file: models/files/${file}`, nav: 'model', full: true, html: '',
  async mount(root, alive) {
    const { mountFile } = await editorCode();
    if (alive()) return mountFile(root, file, { api, onDeleted: toModels });
  },
});
async function mountEmbeds(root, alive) {
  const spots = [...root.querySelectorAll('[data-embed]')];
  if (!spots.length) return;
  const [{ mountEmbed, storeys }, models, { mountSteps }] = await Promise.all([stageCode(), api('/api/models'), spots.some(el => 'steps' in el.dataset) ? import('/model-player.js') : {}]);
  if (!alive()) return;
  const open = spots.map(el => {
    const m = models.find(x => x.id === el.dataset.embed);
    if (!m || m.error) { el.textContent = 'This model is missing.'; return; }
    if ('steps' in el.dataset) return mountSteps(el, m);
    const e = mountEmbed(el, m.parts), cut = el.parentElement.querySelector('[data-embed-cut]');
    cut.innerHTML = '<option value="0">Everything</option>' + Array.from({ length: storeys(m.parts) }, (_, i) => `<option value="${i + 1}">${i ? `Up to floor ${i + 1}` : 'Ground floor only'}</option>`).join('');
    cut.disabled = false;
    cut.onchange = () => e.show(Number(cut.value));
    return e;
  });
  return { destroy: () => open.forEach(e => e?.destroy()) };
}

let renderNo = 0;
async function render(keepScroll) {
  const no = ++renderNo;
  const [name, arg] = (location.hash.slice(1) || 'topics').split('/');
  const id = arg && decodeURIComponent(arg);
  // choosing another item only swaps the side panel, so the grid keeps its place
  if (name === 'item' && current.items && $('#slots')) {
    const item = (await loadItems()).items.find(i => i.key === id);
    $('#detail').innerHTML = itemDetail(item);
    document.querySelectorAll('[data-item]').forEach(b => b.setAttribute('aria-pressed', b.dataset.item === id));
    current.label = item ? `Item: ${item.name} (${item.key})` : 'Items';
    return;
  }
  let v;
  try {
    v = await (name === 'topic' ? showTopic(id) : name === 'items' || name === 'item' ? showItems(id) : name === 'tests' ? showTests()
      : name === 'models' ? showModels() : name === 'model' ? showModel(id) : name === 'model-file' ? showFile(id) : showTopics());
  } catch (e) {
    v = { label: 'Error', html: `<h1>Could not load this page</h1><p class="error">${esc(e.message)}</p><p>Check that the Skrapheim server is running, then reload.</p>` };
  }
  if (no !== renderNo) return;
  const y = view.scrollTop;
  current.mounted?.destroy();
  current = v;
  view.classList.toggle('full', !!v.full);
  view.innerHTML = `<div class="${v.full ? 'fill' : 'wrap'}">${v.html}</div>`;
  view.scrollTop = keepScroll ? y : 0;
  document.querySelectorAll('[data-nav]').forEach(a => a.dataset.nav === v.nav ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (v.items) fillSlots();
  const alive = () => current === v, root = view.firstElementChild;
  try {
    const mounted = await (v.mount ? v.mount(root, alive) : mountEmbeds(root, alive));
    if (alive()) v.mounted = mounted; else mounted?.destroy();
  } catch (e) {
    if (alive()) root.insertAdjacentHTML('afterbegin', `<p class="error">The 3D view could not start: ${esc(e.message)}. If Skrapheim was just updated, type restart in the run.bat window, then reload this page.</p>`);
  }
}
addEventListener('hashchange', () => render());

view.addEventListener('click', e => {
  if (e.target.closest('[data-fresh]')) freshModel = true;
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.ask) {
    input.value = b.dataset.ask; grow(); input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  } else if (b.dataset.item) {
    location.hash = `item/${encodeURIComponent(b.dataset.item)}`;
  } else if (b.dataset.cat) {
    filter.cat = b.dataset.cat;
    view.querySelectorAll('[data-cat]').forEach(x => x.setAttribute('aria-pressed', x === b));
    fillSlots();
  } else if (b.dataset.grade) {
    const box = b.closest('.grades');
    box.querySelectorAll('.grade').forEach(x => x.setAttribute('aria-pressed', x === b));
    box.querySelector('.grade-detail').innerHTML = gradeDetail(current.topic.blocks[box.dataset.block].grades[b.dataset.grade]);
  }
});
view.addEventListener('change', e => { if (e.target.id === 'model-file' && e.target.files[0]) uploadModel(e.target.files[0]); });
view.addEventListener('input', e => { if (e.target.id === 'q') { filter.q = e.target.value; fillSlots(); } });

view.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.classList.add('missing'); }, true);

// ---------- chat ----------
const logEl = $('#chat-log'), input = $('#chat-input'), toggle = $('#chat-toggle'), errEl = $('#chat-error');
const shown = new Map();
let online = false, status = '', connected = false;

function grow() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight + 2, 180) + 'px'; }
function setOpen(open) {
  logEl.hidden = !open;
  toggle.setAttribute('aria-expanded', open);
  $('#preview').hidden = open;
  if (open) logEl.scrollTop = logEl.scrollHeight;
}
toggle.onclick = () => setOpen(logEl.hidden);

function meta(m) {
  const time = new Date(m.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return m.from === 'claude' ? `Claude, ${time}` : `You, ${time}${m.delivered ? '' : ' (waiting for Claude)'}`;
}
function addMessage(m) {
  if (shown.has(m.id)) {
    if (m.delivered) delivered(m.id);
    return;
  }
  const atEnd = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 60;
  const el = document.createElement('div');
  el.className = `msg ${m.from}`;
  el.innerHTML = `<span class="meta">${meta(m)}</span>${m.from === 'user' ? esc(m.text) : markdown(m.text)}`;
  shown.set(m.id, { el, m });
  logEl.append(el);
  showPresence();
  if (atEnd || m.from === 'user') logEl.scrollTop = logEl.scrollHeight;
  $('#preview').textContent = `${m.from === 'user' ? 'You: ' : ''}${m.text.replace(/[*`#|\n]+/g, ' ')}`;
}
function delivered(id) {
  const s = shown.get(id);
  if (s) { s.m.delivered = true; s.el.querySelector('.meta').textContent = meta(s.m); }
}
function showPresence() {
  // dots by the message box: Claude is busy, or your last message has no answer yet
  const last = [...shown.keys()].reduce((a, b) => Math.max(a, b), 0);
  $('#waiting').hidden = !(connected && online && (status || shown.get(last)?.m.from === 'user'));
  $('#dot').className = 'dot' + (!connected || !online ? '' : status ? ' busy' : ' on');
  $('#presence').textContent = !connected ? 'Server not running' : !online ? 'Claude is not listening. Messages will wait.' : status || 'Claude is listening';
}
async function syncChat() {
  const c = await api('/api/chat');
  c.messages.forEach(addMessage);
  ({ online, status } = c);
  showPresence();
}

let sending = false;
$('#chat-form').addEventListener('submit', async e => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || sending) return;
  sending = true;
  errEl.hidden = true;
  try {
    // MARK_A, MARK_B and so on keep a copy of the open build, so Claude can see what was built between two of them
    let kept = '';
    if (current.mounted?.parts && location.hash !== '#model/live-build') try { // every message brings the open build along, saved or not
      await api('/api/models', { id: 'live-build', title: 'Live build', summary: 'The build that was open at the last chat message, for Claude. Replaced every time.', parts: current.mounted.parts() });
      kept = [' (live-build)', current.mounted.standing()].filter(Boolean).join(' ');
    } catch { /* the message matters more */ }
    for (const mark of current.mounted?.parts ? new Set(text.toUpperCase().match(/\bMARK_\w+/g)) : []) {
      const { id } = await api('/api/models', { title: mark.replace('_', ' '), summary: `A copy of the open build, made by ${mark} in the chat.`, parts: current.mounted.parts() });
      kept += `, ${mark} = ${id}`;
    }
    addMessage(await api('/api/chat', { text, view: current.label + kept }));
    input.value = ''; grow(); setOpen(true);
    document.dispatchEvent(new Event('chat-sent')); // the first person view goes on
  } catch (err) {
    errEl.textContent = `Message not sent: ${err.message}. Your text is still in the box.`;
    errEl.hidden = false;
  } finally { sending = false; }
});
input.addEventListener('input', grow);
input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#chat-form').requestSubmit(); }
});

// EventSource cannot send the token header, so read the stream with fetch.
const on = {
  message: m => { addMessage(m); if (m.from === 'claude') setOpen(true); },
  delivered: d => delivered(d.id),
  presence: p => { ({ online, status } = p); showPresence(); },
  content: async ({ kind }) => {
    if (current.full) { // never redraw over an open 3D view
      if (kind === 'models' && current.mounted?.onDisk) current.mounted.onDisk(await api('/api/models'));
    } else if (!current.items) render(true);
  },
  open: async o => {
    const id = o.hash.match(/^spawn\/(.+)/)?.[1]; // Claude puts a model into the build that is open
    if (!id) { location.hash = o.hash; return; }
    const m = (await api('/api/models')).find(x => x.id === id);
    if (m?.parts && current.mounted?.spawn) current.mounted.spawn(m.parts); else location.hash = `model/${id}`;
  },
};
async function listen() {
  for (;;) {
    try {
      const res = await fetch('/api/events', { headers: { 'x-token': token } });
      if (res.status === 401) return location.reload();
      if (!res.ok) throw new Error(res.status);
      connected = true;
      await syncChat();
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let buf = ''; ;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) {
          const ev = buf.slice(0, i).match(/^event: (\w+)\ndata: (.*)$/);
          if (ev) on[ev[1]]?.(JSON.parse(ev[2]));
        }
      }
    } catch { /* retried below */ }
    connected = false; showPresence();
    await new Promise(r => setTimeout(r, 2000));
  }
}

loadItems().then(d => { $('#build').textContent = d.build ? `Game build ${d.build}` : ''; }).catch(() => {});
render();
listen();
