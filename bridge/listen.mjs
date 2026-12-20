// Prints one line per chat message typed in the web page. Claude runs this under its
// Monitor tool, so every line lands in the live session. Reconnects if the server restarts.
import { PORT, headers, post } from './common.mjs';

const LIMIT = 1500; // long messages are cut in notifications; say.mjs --read prints them whole
const seen = new Set();
let down = false;

async function onMessage(m) {
  if (!seen.has(m.id)) {
    seen.add(m.id);
    const cut = m.text.length > LIMIT;
    console.log('WEB CHAT ' + JSON.stringify({
      id: m.id, viewing: m.view, text: cut ? m.text.slice(0, LIMIT) : m.text,
      ...(cut && { truncated: `run: node bridge/say.mjs --read ${m.id}` }),
    }));
  }
  await post('/api/ack', { id: m.id });
}

for (;;) {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/listen`, { headers: headers() });
    if (!res.ok) throw new Error(`server answered ${res.status}`);
    if (down) { console.log('BRIDGE reconnected'); down = false; }
    let buf = '';
    const dec = new TextDecoder();
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const data = buf.slice(0, i).split('\n').find(l => l.startsWith('data: '));
        buf = buf.slice(i + 2);
        if (data) await onMessage(JSON.parse(data.slice(6)));
      }
    }
    throw new Error('stream closed');
  } catch (e) {
    if (!down) { console.log(`BRIDGE lost the web server (${e.cause?.code || e.message}); retrying`); down = true; }
    await new Promise(r => setTimeout(r, 2000));
  }
}
