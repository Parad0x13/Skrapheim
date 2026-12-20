// Works out the clouds of the first person view once, by stepping through them in 3D, and keeps them as a picture.
// node tools/make-sky.mjs <out.rgba> [width]      then tools/make-sky.py turns that into public/sky-picture.js
// The page only shows the picture, so the clouds cost nothing while playing. Shapes are our own noise, not the game's data.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';

const SUN = (v => { const l = Math.hypot(...v); return v.map(x => x / l); })([.55, 1, .35]); // where model-stage.js puts the sun
const LOW = 1.3, HIGH = 2.9, EARTH = 6371; // km
const N = 96; // noise cells repeat after N samples
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

function noises() {
  const hash = (x, y, z, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ h >>> 13, 1274126177); h = Math.imul(h ^ h >>> 16, 2246822519); return ((h ^ h >>> 13) >>> 0) / 4294967296; };
  const value = (x, y, z, n, s) => { // smooth noise that repeats after n cells
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = t => t * t * t * (t * (t * 6 - 15) + 10), u = f(x - i), v = f(y - j), w = f(z - k);
    const at = (a, b, c) => hash((i + a) % n, (j + b) % n, (k + c) % n, s), mix = (a, b, t) => a + (b - a) * t;
    return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v), mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v), w);
  };
  const cells = (x, y, z, n, s) => { // 1 in the middle of a round cell, 0 between them
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    let best = 9;
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) {
      const X = i + a, Y = j + b, Z = k + c, q = (X + n) % n, r = (Y + n) % n, t = (Z + n) % n;
      const d = (X + hash(q, r, t, s) - x) ** 2 + (Y + hash(q, r, t, s + 1) - y) ** 2 + (Z + hash(q, r, t, s + 2) - z) ** 2;
      if (d < best) best = d;
    }
    return 1 - Math.min(1, Math.sqrt(best));
  };
  const make = fn => { const out = new Float32Array(new SharedArrayBuffer(N ** 3 * 4)); let i = 0; for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) out[i++] = fn(x / N, y / N, z / N); return out; };
  const soft = make((x, y, z) => [4, 8, 16, 32].reduce((s, n, o) => s + value(x * n, y * n, z * n, n, 11 + o) * .5 ** o, 0) / 1.875);
  const round = make((x, y, z) => [5, 10, 20].reduce((s, n, o) => s + cells(x * n, y * n, z * n, n, 31 + o * 5) * [.6, .27, .13][o], 0));
  return { soft, round };
}

function draw({ soft, round, width, height, from, to }) {
  const look = (v, x, y, z) => { // between the samples, repeating
    x = (x - Math.floor(x)) * N; y = (y - Math.floor(y)) * N; z = (z - Math.floor(z)) * N;
    const i = x | 0, j = y | 0, k = z | 0, u = x - i, w = y - j, t = z - k, a = i % N, b = (i + 1) % N, c = j % N * N, d = (j + 1) % N * N, e = k % N * N * N, f = (k + 1) % N * N * N;
    const p = (v[a + c + e] * (1 - u) + v[b + c + e] * u) * (1 - w) + (v[a + d + e] * (1 - u) + v[b + d + e] * u) * w;
    const q = (v[a + c + f] * (1 - u) + v[b + c + f] * u) * (1 - w) + (v[a + d + f] * (1 - u) + v[b + d + f] * u) * w;
    return p * (1 - t) + q * t;
  };
  const density = (x, h, z, fine) => { // h: 0 at the base of the layer, 1 at its top
    if (h <= 0 || h >= 1) return 0;
    const field = look(soft, x / 26 + .37, .21, z / 26 + .11) * .6 + look(soft, x / 9, .63, z / 9 + .4) * .4; // where the clouds are
    const full = smooth(.535, .74, field);
    if (full <= 0) return 0;
    const shape = smooth(0, .1, h) * (1 - smooth(.15 + .6 * full, .35 + .65 * full, h));
    if (shape <= 0) return 0;
    const bulk = look(round, x / 3.6, h * .44, z / 3.6) * .6 + look(soft, x / 3.1, h * .5 + .5, z / 3.1) * .55;
    let d = bulk * shape - (1 - full * .62) * .62;
    if (d <= 0) return 0;
    if (fine) d -= ((1 - look(round, x / 1.1, h * 1.45, z / 1.1)) * .13 + (1 - look(soft, x / .6, h * 2.6, z / .6)) * .11) * (1 - smooth(0, .4, d));
    return clamp(d * 3.2);
  };
  const out = new Uint8Array((to - from) * width * 4), thick = HIGH - LOW;
  for (let row = from; row < to; row++) {
    const el = ((1 - (row + .5) / height) ** (1 / .6)) * Math.PI / 2, sin = Math.sin(el), cos = Math.cos(el);
    const reach = r => -EARTH * sin + Math.sqrt((EARTH * sin) ** 2 + 2 * EARTH * r + r * r);
    const near = reach(LOW), far = reach(HIGH), steps = Math.round(clamp((far - near) / .05, 40, 150)), step = (far - near) / steps;
    const haze = smooth(90, 8, near); // far clouds sink into the haze
    for (let col = 0; col < width; col++) {
      const az = (col + .5) / width * 2 * Math.PI, dx = Math.sin(az) * cos, dz = Math.cos(az) * cos, toSun = dx * SUN[0] + sin * SUN[1] + dz * SUN[2];
      const phase = .72 + .28 * Math.max(0, toSun) ** 2 + .5 * Math.max(0, toSun) ** 24;
      let through = 1, lit = 0, t = near + step * ((Math.sin(col * 12.9898 + row * 78.233) * 43758.5453 % 1 + 1) % 1);
      for (let i = 0; i < steps && through > .01; i++, t += step) {
        const x = dx * t, z = dz * t, h = (sin * t + t * t * cos * cos / 2 / EARTH - LOW) / thick, d = density(x, h, z, true);
        if (d <= 0) continue;
        let shade = 0;
        for (let k = 1, s = .05; k <= 6; k++, s *= 1.55) shade += density(x + SUN[0] * s * k * .7, h + SUN[1] * s * k * .7 / thick, z + SUN[2] * s * k * .7, false) * s;
        const direct = Math.max(Math.exp(-shade * 5.5), .5 * Math.exp(-shade * 1.4)) * phase, light = clamp(direct * .95 + .2 + .25 * h), keep = Math.exp(-d * step * 9);
        lit += light * through * (1 - keep);
        through *= keep;
      }
      let a = (1 - through) * haze, l = a > 0 ? lit / (1 - through) : 1;
      { // thin high streaks
        const t = reach(8), x = dx * t, z = dz * t, u = x * .8 + z * .6, w = z * .8 - x * .6;
        const veil = smooth(.5, .8, look(soft, u / 60, .13, w / 60 + .3)) * (.35 + .65 * smooth(.35, .75, look(soft, u / 30 + look(soft, w / 25, .7, u / 25) * .3, .5, w / 7))) * .42 * smooth(120, 20, t), b = a + veil * (1 - a);
        if (b > 0) l = (l * a + veil * (1 - a)) / b;
        a = b;
      }
      const o = ((row - from) * width + col) * 4;
      for (let c = 0; c < 3; c++) out[o + c] = [178, 197, 220][c] + (255 - [178, 197, 220][c]) * clamp(l) ** .8;
      out[o + 3] = Math.round(a * 255);
    }
  }
  return out;
}

if (!isMainThread) parentPort.postMessage(draw(workerData));
else {
  const [file, w] = process.argv.slice(2), width = Number(w) || 4096, height = width / 4, vols = noises(), bands = 64, out = Buffer.alloc(width * height * 4);
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < bands) {
      const b = next++, from = Math.floor(b * height / bands), to = Math.floor((b + 1) * height / bands);
      out.set(await new Promise((ok, no) => new Worker(new URL(import.meta.url), { workerData: { ...vols, width, height, from, to } }).on('message', ok).on('error', no)), from * width * 4);
    }
  }));
  fs.writeFileSync(file, out);
}
