// Loads the game's own meshes and textures, copied from the local install by tools/extract_models.py.
// public/game-assets/ stays on this PC. Without it, parts are drawn as simple shapes.
import * as THREE from 'three';
import { useShapes } from '/walk.js';

const DIR = '/game-assets/';
const models = new Map(), hits = new Map(), materials = new Map(), clipped = new Map();

async function load() {
  const res = await fetch(`${DIR}index.json`);
  if (!res.ok) return false;
  const index = await res.json(), bin = await fetch(DIR + index.bin);
  if (!bin.ok) throw new Error(`${index.bin} is missing`);
  const data = await bin.arrayBuffer(), loader = new THREE.TextureLoader();
  const texture = async (file, color, repeat) => {
    const t = await loader.loadAsync(`${DIR}tex/${file}`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.repeat.set(...repeat);
    return t;
  };
  await Promise.all(Object.entries(index.materials).map(async ([name, m]) => {
    const [map, normalMap] = await Promise.all([m.map && texture(m.map, true, m.repeat), m.normal && texture(m.normal, false, m.repeat)]);
    materials.set(name, new THREE.MeshStandardMaterial({
      name, map: map || null, normalMap: normalMap || null, roughness: .88, metalness: 0, alphaTest: m.cutoff || 0,
      side: m.double ? THREE.DoubleSide : THREE.FrontSide, color: m.color ? new THREE.Color().setRGB(...m.color, THREE.SRGBColorSpace) : '#ffffff',
    }));
  }));
  for (const [name, prims] of Object.entries(index.models)) {
    models.set(name, prims.map(({ material, vertices, indices, at }) => {
      const g = new THREE.BufferGeometry();
      for (const [key, n] of [['position', 3], ['normal', 3], ['uv', 2]]) {
        g.setAttribute(key, new THREE.BufferAttribute(new Float32Array(data, at, vertices * n), n));
        at += vertices * n * 4;
      }
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(data, at, indices), 1));
      return { material, geometry: g };
    }));
  }
  for (const [name, list] of Object.entries(index.hits ?? {})) hits.set(name, list.map(({ kind, vertices, indices, at }) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data, at, vertices * 3), 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(data, at + vertices * 12, indices), 1));
    const faces = g.toNonIndexed();
    faces.computeVertexNormals();
    return { kind, geometry: faces, edges: new THREE.EdgesGeometry(g, 1) };
  }));
  const walk = await fetch(`${DIR}walk.json`);
  if (walk.ok) useShapes(await walk.json());
  if (index.ground) {
    const { map, normal, tile } = index.ground;
    sand = { map: await texture(map, true), normalMap: await texture(normal), tile };
  }
  const icon = f => f && `${DIR}tex/${f}`;
  plan = (index.plan ?? []).map(p => ({ ...p, icon: icon(p.icon) }));
  hammerMenu = Object.fromEntries(Object.entries(index.upgrades ?? {}).map(([k, m]) => [k, { ...m, icon: icon(m.icon) }]));
  return true;
}
/** The building plan's wheel as the game lists it: [{ type, name, icon }], and the hammer's: { wood: { name, text, icon }, ..., rotate, demolish }. */
export let plan = [], hammerMenu = {};
/** The desert's sand: { map, normalMap, tile: metres per tile }, or null. */
export let sand = null;
export let available = false;
try { available = await load(); } catch (e) { models.clear(); console.warn('Game models could not be loaded, drawing simple shapes instead:', e.message); }

/** Cuts away everything below height y, so foundations stop at the ground. */
function cutBelow(source, y) {
  const at = Object.fromEntries(['position', 'normal', 'uv'].map(k => [k, source.getAttribute(k)])), ids = source.index.array;
  const out = { position: [], normal: [], uv: [] };
  const read = i => Object.fromEntries(Object.entries(at).map(([k, a]) => [k, Array.from(a.array.subarray(i * a.itemSize, (i + 1) * a.itemSize))]));
  for (let t = 0; t < ids.length; t += 3) {
    const tri = [read(ids[t]), read(ids[t + 1]), read(ids[t + 2])], poly = [];
    tri.forEach((a, i) => {
      const b = tri[(i + 1) % 3], ha = a.position[1] - y, hb = b.position[1] - y;
      if (ha >= 0) poly.push(a);
      if (ha * hb < 0) {
        const f = ha / (ha - hb);
        poly.push(Object.fromEntries(Object.keys(a).map(k => [k, a[k].map((v, n) => v + (b[k][n] - v) * f)])));
      }
    });
    for (let i = 2; i < poly.length; i++) for (const v of [poly[0], poly[i - 1], poly[i]]) for (const k in out) out[k].push(...v[k]);
  }
  const g = new THREE.BufferGeometry();
  for (const k in out) g.setAttribute(k, new THREE.Float32BufferAttribute(out[k], at[k].itemSize));
  return g;
}

/** The game's own collision shapes for a model: [{ kind, geometry, edges }]. kind: 'solid' (stops everything), 'move' (only people walking) or 'build' (only keeps other deployables and pieces out). */
export const gameHits = name => hits.get(name) ?? [];

/** [{ geometry, material }] for a model such as "wall.stone", or null. floor: local height to cut at. */
export function gameModel(name, floor = -Infinity) {
  const prims = models.get(name);
  if (!prims) return null;
  if (floor <= -2.99) return prims.map(p => ({ geometry: p.geometry, material: materials.get(p.material) }));
  const key = `${name}@${floor.toFixed(2)}`;
  if (!clipped.has(key)) {
    if (clipped.size > 60) { for (const list of clipped.values()) list.forEach(p => p.geometry.dispose()); clipped.clear(); }
    clipped.set(key, prims.map(p => ({ geometry: cutBelow(p.geometry, floor), material: materials.get(p.material) })));
  }
  return clipped.get(key);
}
