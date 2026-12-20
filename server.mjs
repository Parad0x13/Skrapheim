// Skrapheim: local web UI + chat bridge into the running Claude Code session.
// No dependencies. Start with run.bat, which also handles the restart command.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4252);
const DATA = process.env.WORKBENCH_DATA || path.join(ROOT, 'data');
const PUBLIC = path.join(ROOT, 'public');
const CONTENT = { topics: path.join(ROOT, 'topics'), tests: path.join(ROOT, 'tests'), models: process.env.WORKBENCH_MODELS || path.join(ROOT, 'models') };
const MODEL_FILES = path.join(CONTENT.models, 'files'); // uploaded .glb, .obj and .stl
const TRASH = path.join(DATA, 'trash');
const RUST = process.env.RUST_DIR || 'C:/Program Files (x86)/Steam/steamapps/common/Rust';
const ITEMS = path.join(RUST, 'Bundles', 'items');
const CHAT = path.join(DATA, 'chat.jsonl');
const TOKEN_FILE = path.join(DATA, 'token');

for (const d of [DATA, TRASH, ...Object.values(CONTENT), MODEL_FILES]) fs.mkdirSync(d, { recursive: true });
if (!fs.existsSync(TOKEN_FILE)) fs.writeFileSync(TOKEN_FILE, crypto.randomBytes(24).toString('hex'));
const TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim();

// ---------- state ----------
const messages = []; // {id, from, text, at, view?, delivered?}
if (fs.existsSync(CHAT)) {
  for (const line of fs.readFileSync(CHAT, 'utf8').split('\n')) {
    if (!line) continue;
    try {
      const r = JSON.parse(line);
      if (r.ack) { const m = messages.find(x => x.id === r.ack); if (m) m.delivered = true; }
      else messages.push(r);
    } catch { console.error('skipped a damaged chat line'); }
  }
}
let nextId = messages.reduce((n, m) => Math.max(n, m.id), 0) + 1;
let status = '';
const browsers = new Set();
let listener = null;

const log = r => fs.appendFileSync(CHAT, JSON.stringify(r) + '\n');
const sse = (res, type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
const broadcast = (type, data) => { for (const b of browsers) sse(b, type, data); };
const presence = () => ({ online: !!listener, status });

function addMessage(from, text, view) {
  const m = { id: nextId++, from, text, at: new Date().toISOString(), ...(view && { view }) };
  messages.push(m);
  log(m);
  broadcast('message', m);
  if (from === 'user' && listener) sse(listener, 'message', m);
  return m;
}

// ---------- game data ----------
// some items ship with an untranslated placeholder such as "#barricade.sandbags.half"
const itemName = i => i.Name && !i.Name.startsWith('#') ? i.Name
  : i.shortname.replace(/[._]+/g, ' ').replace(/^./, c => c.toUpperCase());
let items = [];
let itemsError = '';
try {
  items = fs.readdirSync(ITEMS).filter(f => f.endsWith('.json')).map(f => {
    const i = JSON.parse(fs.readFileSync(path.join(ITEMS, f), 'utf8').replace(/^\uFEFF/, ''));
    return {
      id: i.itemid, key: i.shortname, name: itemName(i), desc: i.Description, cat: i.Category,
      stack: i.stackable, rarity: i.rarity, hp: i.condition?.enabled ? i.condition.max : null,
      repair: !!i.condition?.repairable, despawnFast: i.quickDespawn, wear: i.isWearable,
      hold: i.isHoldable, skins: i.HasSkins,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
} catch (e) { itemsError = `Could not read item files in ${ITEMS}: ${e.message}`; console.error(itemsError); }
let build = null;
try {
  build = fs.readFileSync(path.join(RUST, '../../appmanifest_252490.acf'), 'utf8').match(/"buildid"\s+"(\d+)"/)?.[1] ?? null;
} catch { /* build number is optional */ }

function loadContent(kind) {
  return fs.readdirSync(CONTENT[kind]).filter(f => f.endsWith('.json')).map(f => {
    const id = f.slice(0, -5);
    try { return { ...JSON.parse(fs.readFileSync(path.join(CONTENT[kind], f), 'utf8')), id }; }
    catch (e) { return { id, title: id, error: `${f} is not valid JSON: ${e.message}` }; }
  }).sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
}
for (const kind of Object.keys(CONTENT)) {
  let t;
  fs.watch(CONTENT[kind], () => { clearTimeout(t); t = setTimeout(() => broadcast('content', { kind }), 150); });
}

// ---------- 3D models ----------
const bad = (msg, code = 400) => Object.assign(new Error(msg), { code });
const MODEL_FILE = /^[a-z0-9][a-z0-9 ._-]{0,100}\.(glb|obj|stl)$/i;
const slug = s => {
  const base = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'model';
  return /^(con|prn|aux|nul|new|com\d|lpt\d)$/.test(base) ? `model-${base}` : base; // names Windows or the page reserve
};
function freeName(dir, stem, ext) {
  let name = stem + ext;
  for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = `${stem}-${n}${ext}`;
  return name;
}
function saveModel(b) {
  const title = String(b.title ?? '').trim().slice(0, 120);
  if (!title) throw bad('Give the model a name first.');
  if (!Array.isArray(b.parts) || b.parts.length > 5000) throw bad('A model needs a list of at most 5,000 parts.');
  for (const p of b.parts) {
    if (typeof p?.type !== 'string' || !Array.isArray(p.pos) || p.pos.length !== 3 || !p.pos.every(Number.isFinite)) throw bad('A part is missing its type or position.');
  }
  if (b.id != null && !/^[a-z0-9-]+$/.test(b.id)) throw bad('Bad model id.');
  const file = b.id != null ? `${b.id}.json` : freeName(CONTENT.models, slug(title), '.json');
  const model = { title, summary: String(b.summary ?? '').slice(0, 500), parts: b.parts };
  const target = path.join(CONTENT.models, file);
  // write beside, then swap in, so a crash cannot leave half a model
  fs.writeFileSync(`${target}.tmp`, `{\n"title": ${JSON.stringify(title)},\n"summary": ${JSON.stringify(model.summary)},\n"parts": [\n${model.parts.map(p => JSON.stringify(p)).join(',\n')}\n]}\n`);
  fs.renameSync(`${target}.tmp`, target);
  return { ...model, id: file.slice(0, -5) };
}
function trashModel({ id, file }) {
  const from = MODEL_FILE.test(file ?? '') ? path.join(MODEL_FILES, file) : /^[a-z0-9-]+$/.test(id ?? '') ? path.join(CONTENT.models, `${id}.json`) : null;
  if (!from || !fs.existsSync(from)) throw bad('That model no longer exists.', 404);
  fs.copyFileSync(from, path.join(TRASH, `${Date.now()}-${path.basename(from)}`));
  fs.unlinkSync(from);
}

// ---------- http ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.json': 'application/json; charset=utf-8' };
// three.js modules import each other by the bare name "three"
const IMPORT_MAP = JSON.stringify({ imports: { three: '/vendor/three/three.module.js' } });
const MAP_HASH = crypto.createHash('sha256').update(IMPORT_MAP).digest('base64');
const CSP = `default-src 'none'; script-src 'self' 'sha256-${MAP_HASH}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' blob: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);

const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
const authed = req => {
  const got = Buffer.from(String(req.headers['x-token'] || ''));
  const want = Buffer.from(TOKEN);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
};
async function rawBody(req, limit) {
  const parts = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw bad(`Too large (the limit is ${limit >> 20 || 1} MB).`, 413);
    parts.push(c);
  }
  return Buffer.concat(parts);
}
async function body(req) {
  const raw = await rawBody(req, 2 << 20);
  try { return JSON.parse(raw.toString('utf8')); }
  catch { throw bad('Body must be JSON.'); }
}
function openStream(req, res, onClose) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  res.write(':ok\n\n');
  const beat = setInterval(() => res.write(':beat\n\n'), 15000);
  res.on('close', () => { clearInterval(beat); onClose(); });
}
function sendFile(res, file, cache = 'no-cache') {
  fs.readFile(file, (err, buf) => {
    if (err) return json(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': cache, 'x-content-type-options': 'nosniff' });
    res.end(buf);
  });
}

async function handle(req, res) {
  // This page can instruct an agent with tool access, so refuse other sites:
  // the Host check stops DNS rebinding, the Origin and token checks stop cross-site posts.
  if (!HOSTS.has(req.headers.host)) return json(res, 403, { error: 'Bad host' });
  if (req.headers.origin && !HOSTS.has(req.headers.origin.replace(/^http:\/\//, ''))) return json(res, 403, { error: 'Bad origin' });
  const url = new URL(req.url, 'http://localhost'), p = url.pathname;

  if (req.method === 'GET') {
    if (p === '/') {
      const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace('__TOKEN__', TOKEN).replace('__IMPORT_MAP__', IMPORT_MAP);
      res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store', 'content-security-policy': CSP });
      return res.end(html);
    }
    if (p === '/api/items') return json(res, 200, { items, build, error: itemsError });
    if (p === '/api/topics' || p === '/api/tests' || p === '/api/models') return json(res, 200, loadContent(p.slice(5)));
    if (p === '/api/model-files') {
      return json(res, 200, fs.readdirSync(MODEL_FILES).filter(f => MODEL_FILE.test(f)).map(f => ({ file: f, bytes: fs.statSync(path.join(MODEL_FILES, f)).size })));
    }
    if (p.startsWith('/model-files/')) {
      const f = decodeURIComponent(p.slice(13));
      return MODEL_FILE.test(f) ? sendFile(res, path.join(MODEL_FILES, f)) : json(res, 404, { error: 'Not found' });
    }
    const vendor = p.match(/^\/vendor\/((?:[A-Za-z0-9-]+\/)*[A-Za-z0-9.-]+\.js)$/);
    if (vendor) return sendFile(res, path.join(PUBLIC, 'vendor', vendor[1]), 'max-age=86400');
    const icon = p.match(/^\/icons\/([a-z0-9._-]+)\.png$/i);
    if (icon) return sendFile(res, path.join(ITEMS, icon[1] + '.png'), 'max-age=86400');
    const game = p.match(/^\/game-assets\/((?:tex\/)?[a-z0-9_-]+\.(?:json|bin|webp))$/);
    if (game) return sendFile(res, path.join(PUBLIC, 'game-assets', game[1]), game[1].endsWith('.json') ? 'no-cache' : 'max-age=3600');
    const asset = p.match(/^\/([a-z0-9-]+\.(?:js|css|svg))$/);
    if (asset) return sendFile(res, path.join(PUBLIC, asset[1]));
  }

  if (p.startsWith('/api/') && !authed(req)) return json(res, 401, { error: 'Missing or wrong token. Reload the page.' });

  if (req.method === 'GET' && p === '/api/chat') return json(res, 200, { messages: messages.slice(-300), ...presence() });
  if (req.method === 'GET' && p === '/api/events') {
    openStream(req, res, () => browsers.delete(res));
    browsers.add(res);
    return sse(res, 'presence', presence());
  }
  if (req.method === 'GET' && p === '/api/listen') {
    if (listener) listener.end(); // newest listener wins
    openStream(req, res, () => { if (listener === res) { listener = null; status = ''; broadcast('presence', presence()); } });
    listener = res;
    broadcast('presence', presence());
    for (const m of messages) if (m.from === 'user' && !m.delivered) sse(res, 'message', m);
    return;
  }
  if (req.method === 'POST') {
    if (p === '/api/model-files') {
      const name = url.searchParams.get('name') ?? '';
      const ext = path.extname(name).toLowerCase();
      if (!['.glb', '.obj', '.stl'].includes(ext)) throw bad('Only .glb, .obj and .stl files can be opened.');
      const file = freeName(MODEL_FILES, slug(path.basename(name, path.extname(name))), ext);
      fs.writeFileSync(path.join(MODEL_FILES, file), await rawBody(req, 64 << 20));
      broadcast('content', { kind: 'models' });
      return json(res, 200, { file });
    }
    const b = await body(req);
    if (p === '/api/chat') {
      const text = String(b.text ?? '').trim();
      if (!text) return json(res, 400, { error: 'Message is empty.' });
      return json(res, 200, addMessage('user', text, b.view ? String(b.view).slice(0, 200) : undefined));
    }
    if (p === '/api/models') return json(res, 200, saveModel(b));
    if (p === '/api/models/delete') { trashModel(b); broadcast('content', { kind: 'models' }); return json(res, 200, { ok: true }); }
    if (p === '/api/ack') {
      const m = messages.find(x => x.id === b.id && x.from === 'user');
      if (!m) return json(res, 404, { error: 'No such message' });
      if (!m.delivered) { m.delivered = true; log({ ack: m.id }); broadcast('delivered', { id: m.id }); }
      return json(res, 200, { ok: true });
    }
    if (p === '/api/agent') {
      if (b.status !== undefined) { status = String(b.status); broadcast('presence', presence()); }
      if (b.text) { status = ''; addMessage('claude', String(b.text)); broadcast('presence', presence()); }
      if (b.open) broadcast('open', { hash: String(b.open) });
      return json(res, 200, { ok: true, browsers: browsers.size });
    }
  }
  json(res, 404, { error: 'Not found' });
}

const server = http.createServer((req, res) => handle(req, res).catch(e => {
  if (!e.code) console.error(e);
  if (!res.headersSent) json(res, Number.isInteger(e.code) ? e.code : 500, { error: e.message });
  else res.end();
}));
server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Skrapheim may already be running.` : e);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Skrapheim is running at http://localhost:${PORT} (${items.length} items, build ${build ?? 'unknown'})`);
  console.log(HELP);
  if (process.env.WORKBENCH_OPEN) exec(`start "" http://localhost:${PORT}`);
});

// ---------- commands typed in the server window ----------
const HELP = 'Type restart or shutdown, then press Enter.';
const RESTART = 75; // run.bat starts the server again when it sees this exit code
function stop(code, note) {
  console.log(note);
  server.close();
  server.closeAllConnections();
  process.exit(code);
}
readline.createInterface({ input: process.stdin }).on('line', line => {
  const cmd = line.trim().toLowerCase();
  if (cmd === 'restart') stop(RESTART, 'Restarting...');
  else if (cmd === 'shutdown') stop(0, 'Shut down.');
  else if (cmd) console.log(`Unknown command: ${cmd}. ${HELP}`);
});
