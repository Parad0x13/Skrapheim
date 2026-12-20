// Claude's side of the web chat.
//   echo "markdown" | node bridge/say.mjs          reply in the chat
//   node bridge/say.mjs --status "Checking..."     show what is being worked on
//   node bridge/say.mjs --open topic/<id>          move the page to a view
//   node bridge/say.mjs --read <id>                print one chat message whole
import { PORT, headers, post } from './common.mjs';

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1] ?? ''; };

if (opt('--read') !== undefined) {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/chat`, { headers: headers() });
  const m = (await res.json()).messages.find(x => x.id === Number(opt('--read')));
  if (!m) throw new Error('No such message');
  console.log(m.text);
} else {
  const body = {};
  if (opt('--status') !== undefined) body.status = opt('--status');
  if (opt('--open')) body.open = opt('--open');
  if (body.status === undefined && (!body.open || args.includes('--stdin'))) {
    const parts = [];
    for await (const c of process.stdin) parts.push(c);
    body.text = Buffer.concat(parts).toString('utf8').trim();
    if (!body.text) throw new Error('Nothing to say: pipe the reply in on stdin.');
  }
  const r = await post('/api/agent', body);
  console.log(`sent (${r.browsers} page${r.browsers === 1 ? '' : 's'} open)`);
}
