import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PORT = Number(process.env.PORT || 4252);
const DATA = process.env.WORKBENCH_DATA || path.join(ROOT, 'data');

export const headers = () => ({
  'content-type': 'application/json',
  'x-token': fs.readFileSync(path.join(DATA, 'token'), 'utf8').trim(),
});

export async function post(url, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}${url}`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error || `server answered ${res.status}`);
  return out;
}
