"""Copies the real look of building pieces and deployables from the installed game into public/game-assets/.

These are Facepunch's meshes and textures, for use on this PC only: that folder is git-ignored and should not be
published or shared. Run through tools/update-game-data.bat. Reads the game's files and changes nothing there.

index.json lists every model as primitives { material, vertices, indices, at }. At byte `at` of models.bin come the
positions (3 floats each), normals (3), uvs (2) and then 32-bit indices, already converted to three.js axes.
"""
import io, json, re, shutil, sys, time
from pathlib import Path

import numpy as np
from PIL import Image
from UnityPy.enums import TextureFormat
from UnityPy.export.Texture2DConverter import parse_image_data
from UnityPy.helpers.MeshHelper import MeshHandler

import extract_building as game

OUT = Path(__file__).resolve().parent.parent / 'public' / 'game-assets'
TEXTURE, ATLAS = 1024, 2048  # longest side; the atlases are shared by every building piece
GRADES = {'twig': 'twig', 'wood': 'wood', 'stone': 'stone', 'metal': 'metal', 'toptier': 'armored'}
# which of a piece's optional sub-models to show: the look of a piece standing on its own
ROOF_PARTS = {'roof.full', 'roof.top.line', 'roof.left.line', 'roof.right.line', 'roof.bottom.line'}
SHOW = {'garage_door_block_unskinned_closed'}  # switched off in the file, shown by the game's own code
ALWAYS = {'ModelConditionTest_Wall', 'ModelConditionTest_FoundationSide'}

wanted = {}  # scene -> prefab path -> model name
for name, (prefab, scene) in game.PIECES.items():
    if not name.startswith('door'):
        for theirs, ours in GRADES.items():
            wanted.setdefault(scene, {})[prefab.replace('.prefab', f'.{theirs}.prefab')] = f'{name}.{ours}'
for theirs, ours in (('wood', 'wood'), ('metal', 'metal'), ('toptier', 'armored')):
    wanted['prefabs'][f'assets/prefabs/building/door.hinged/door.hinged.{theirs}.prefab'] = f'door.{ours}'
wanted['prefabs'][game.PIECES['door.garage'][0]] = 'door.garage.metal'
for name, (prefab, scene) in game.ITEMS.items():
    wanted.setdefault(scene, {})[prefab] = name


def manifest():
    """Maps the game's asset ids to prefab paths."""
    file = game.open_file(next(n for n in game.bundles['content'].files if not n.endswith(('.resS', '.resource'))))
    for o in file.objects.values():
        if o.type.name == 'MonoBehaviour' and o.byte_size > 1_000_000 and o.peek_name() == 'manifest':
            return {e['guid']: e['name'].lower() for e in o.read_typetree()['prefabProperties']}
    raise SystemExit('The asset id table was not found in the game files.')


def matrix(tr):
    p, q, s = (tr[f'm_Local{k}'] for k in ('Position', 'Rotation', 'Scale'))
    x, y, z, w = q['x'], q['y'], q['z'], q['w']
    m = np.eye(4)
    m[:3, :3] = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                          [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                          [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]) * [s['x'], s['y'], s['z']]
    m[:3, 3] = p['x'], p['y'], p['z']
    return m


def streamed(info):
    view = next((b.files[n] for b in game.bundles.values() for n in [info['path'].split('/')[-1]] if n in b.files), None)
    return bytes(view[info['offset']:info['offset'] + info['size']]) if view is not None else None


meshes = {}


def load_mesh(ref, home):
    o, _ = game.follow(ref, home)
    if not o or o.type.name != 'Mesh':
        return None
    key = id(o)
    if key not in meshes:
        m = o.read()
        if m.m_StreamData and m.m_StreamData.size:
            m.m_VertexData.m_DataSize = streamed({'path': m.m_StreamData.path, 'offset': m.m_StreamData.offset, 'size': m.m_StreamData.size})
            m.m_StreamData.path, m.m_StreamData.size = '', 0
        h = MeshHandler(m)
        h.process()
        if not h.m_VertexCount:
            return None
        pos = np.array(h.m_Vertices, np.float64).reshape(h.m_VertexCount, -1)[:, :3]
        nor = np.array(h.m_Normals, np.float64).reshape(h.m_VertexCount, -1)[:, :3] if h.m_Normals else np.zeros_like(pos)
        uv = np.array(h.m_UV0, np.float32).reshape(h.m_VertexCount, -1)[:, :2] if h.m_UV0 else np.zeros((h.m_VertexCount, 2), np.float32)
        meshes[key] = m.m_Name, pos, nor, uv, [np.array(t, np.uint32).reshape(-1, 3) for t in h.get_triangles()]
    return meshes[key]


materials, skipped = {}, {}


def use_material(ref, home):
    """Registers a material and returns its name, or None for decals, effects and other things not worth drawing."""
    m, file = game.tree(ref, home)
    if not m:
        return None
    shader, _ = game.tree(m['m_Shader'], file)
    kind = shader['m_ParsedForm']['m_Name'] if shader else '?'
    if not kind.startswith(('Rust/Standard', 'Standard')) or re.search('Decal|Particle|Glass|Refract', kind):
        skipped[m['m_Name']] = kind
        return None
    name = m['m_Name']
    if name not in materials:
        pairs = lambda k: dict(p if isinstance(p, (list, tuple)) else (p['first'], p['second']) for p in m['m_SavedProperties'][k])
        tex, col, num = pairs('m_TexEnvs'), pairs('m_Colors'), pairs('m_Floats')
        entry = {'shader': kind}
        c = col.get('_Color')
        if c and min(c['r'], c['g'], c['b']) < .99:
            entry['color'] = [round(min(c[k], 1), 4) for k in 'rgb']
        if num.get('_Mode') == 1 or num.get('_Cutoff', 0) and 'Cutout' in kind:
            entry['cutoff'] = round(num.get('_Cutoff', .5), 3)
        if num.get('_Cull') == 0:
            entry['double'] = True
        main = tex.get('_MainTex')
        if main and [main['m_Scale']['x'], main['m_Scale']['y']] != [1, 1]:
            entry['repeat'] = [main['m_Scale']['x'], main['m_Scale']['y']]
        for slot, key in (('map', '_MainTex'), ('normal', '_BumpMap')):
            if tex.get(key) and tex[key]['m_Texture']['m_PathID']:
                spec = tex.get('_SpecGlossMap') if slot == 'map' and 'Specular setup' in kind else None
                file_name = save_texture(tex[key]['m_Texture'], file, slot == 'normal', spec and spec['m_Texture'])
                if file_name:
                    entry[slot] = file_name
        materials[name] = entry
    return name


BLOCK = {TextureFormat.DXT1: 8, TextureFormat.BC4: 8, TextureFormat.DXT5: 16, TextureFormat.BC5: 16, TextureFormat.BC7: 16, TextureFormat.BC6H: 16}
saved = {}


def decode(ref, home):
    """Returns (object, name, image) for a texture, or None."""
    o, _ = game.follow(ref, home)
    if not o or o.type.name != 'Texture2D':
        return None
    if id(o) in saved:
        return o, None, None
    t = o.read_typetree()
    w, h, fmt = t['m_Width'], t['m_Height'], TextureFormat(t['m_TextureFormat'])
    limit = ATLAS if 'atlas' in t['m_Name'].lower() else TEXTURE
    data = streamed(t['m_StreamData']) if t['m_StreamData']['size'] else bytes(t['image data'])
    if data is None:
        return None
    # step down the stored smaller versions instead of decoding the full size
    at, level = 0, 0
    while fmt in BLOCK and max(w, h) > limit and level + 1 < t['m_MipCount']:
        at += max(1, (w + 3) // 4) * max(1, (h + 3) // 4) * BLOCK[fmt]
        w, h, level = max(1, w // 2), max(1, h // 2), level + 1
    if fmt in BLOCK:
        data = data[at:at + max(1, (w + 3) // 4) * max(1, (h + 3) // 4) * BLOCK[fmt]]
    img = parse_image_data(data, w, h, fmt, (6000, 3, 28, 1), 19, None, True).convert('RGBA')
    img.thumbnail((limit, limit))
    return o, t['m_Name'], img


def save_texture(ref, home, normal, specular=None):
    got = decode(ref, home)
    if not got:
        return None
    o, name, img = got
    if id(o) in saved:
        return saved[id(o)]
    spec = decode(specular, home) if specular and specular['m_PathID'] else None
    if spec:
        # these materials keep bare metal's colour in the specular map and leave the base map black there
        a = np.asarray(img, np.float32)
        s = np.asarray(spec[2].convert('RGB').resize(img.size), np.float32)
        metal = np.clip((s.max(-1, keepdims=True) / 255 - .25) / .3, 0, 1)
        a = np.concatenate([a[..., :3] * (1 - metal) + np.maximum(s, a[..., :3]) * metal, a[..., 3:]], -1)
        img = Image.fromarray(a.clip(0, 255).astype(np.uint8))
    if normal:
        a = np.asarray(img, np.float32) / 127.5 - 1
        # x sits in alpha when red is solid white, otherwise in red; z is worked out from the other two
        x = a[..., 3] if a[..., 0].mean() > .95 else a[..., 0]
        y = a[..., 1]
        z = np.sqrt(np.clip(1 - x * x - y * y, 0, 1))
        img = Image.fromarray(((np.stack([x, y, z], -1) + 1) * 127.5).clip(0, 255).astype(np.uint8))
    elif img.getchannel('A').getextrema()[0] > 250:
        img = img.convert('RGB')
    stem = re.sub(r'[^a-z0-9_-]+', '_', name.lower())
    file = f'{stem}.webp'
    if file in saved.values():
        file = f'{stem}-{len(saved)}.webp'
    img.save(TMP / 'tex' / file, 'WEBP', quality=88)
    saved[id(o)] = file
    return file


def collect(go, file, parent, scene, guids, out, depth=0):
    """Adds every visible mesh under a prefab to out as (material, positions, normals, uvs, triangles)."""
    skip = set()  # renderers that only belong to lower levels of detail

    def walk(go, parent, top):
        parts = [(file.objects[c['component']['m_PathID']], c['component']['m_PathID']) for c in go['m_Component']]
        trees = [(o.type.name, o.read_typetree(), pid) for o, pid in parts if o.type.name in
                 ('Transform', 'MeshFilter', 'MeshRenderer', 'MonoBehaviour', 'LODGroup')]
        tr = next((x for k, x, _ in trees if k == 'Transform'), None)
        if tr is None or not (go['m_IsActive'] or top or go['m_Name'] in SHOW):
            return
        world = parent @ (np.eye(4) if top else matrix(tr))
        mesh = renderer = None
        condition, tests = None, set()
        for kind, x, pid in trees:
            if kind == 'MeshFilter' and x['m_Mesh']['m_PathID']:
                mesh = x['m_Mesh']
            elif kind == 'MeshRenderer':
                renderer = (x, pid)
            elif kind == 'LODGroup':
                first = {r['renderer']['m_PathID'] for r in x['m_LODs'][0]['renderers']} if x['m_LODs'] else set()
                skip.update(r['renderer']['m_PathID'] for l in x['m_LODs'][1:] for r in l['renderers'] if r['renderer']['m_PathID'] not in first)
            elif kind == 'MonoBehaviour':
                script, _ = game.tree(x['m_Script'], file)
                cls = script['m_ClassName'] if script else ''
                if cls == 'ConditionalModel':
                    condition = guids.get(x['prefab']['guid'])
                elif cls.startswith('ModelConditionTest'):
                    tests.add(cls)
                elif cls == 'MeshLOD' and x.get('States'):
                    mesh = x['States'][0]['mesh']
                elif cls == 'RendererLOD' and x.get('States'):
                    keep = x['States'][0].get('renderer', {}).get('m_PathID')
                    skip.update(s['renderer']['m_PathID'] for s in x['States'][1:] if s.get('renderer') and s['renderer']['m_PathID'] != keep)
        name = go['m_Name'].lower()
        if condition and depth < 3 and (tests <= ALWAYS or name in ROOF_PARTS):
            for other in ('prefabs', 'props.other', 'props.common', 'bootstrap'):
                f2, found = roots(other)
                if condition in found:
                    collect(found[condition].read_typetree(), f2, world, other, guids, out, depth + 1)
                    break
            else:
                print('  not found:', condition)
        lower = re.search(r'lod[_ ]?([1-9])$', name)
        if mesh and renderer and not lower and not re.search(r'_open_|gib|preview|collision|shadow', name):
            pending.append((mesh, renderer, world))
        for c in tr['m_Children']:
            child = file.objects[c['m_PathID']].read_typetree()
            walk(file.objects[child['m_GameObject']['m_PathID']].read_typetree(), world, False)

    pending = []
    walk(go, parent, True)
    for ref, (r, pid), world in pending:
        if pid in skip:
            continue
        got = load_mesh(ref, file)
        if not got:
            continue
        _, pos, nor, uv, subs = got
        p = pos @ world[:3, :3].T + world[:3, 3]
        n = nor @ np.linalg.inv(world[:3, :3])
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
        mirrored = np.linalg.det(world[:3, :3]) < 0
        for i, tri in enumerate(subs):
            mats = r['m_Materials']
            mat = use_material(mats[min(i, len(mats) - 1)], file) if mats and len(tri) else None
            if mat:
                flip = np.array([1, 1, -1])
                out.append((mat, p * flip, n * flip, uv, tri if mirrored else tri[:, ::-1]))


PLANNER = 'assets/prefabs/tools/planner/building_planner.entity.prefab'
RENAMED = {'block.stair.ushape': 'stairs.u', 'block.stair.lshape': 'stairs.l'}


def save_icon(ref, home, name):
    sprite, file = game.tree(ref, home)
    return save_sprite(sprite, file, name)


def save_sprite(sprite, file, name):
    got = decode(sprite['m_RD']['texture'], file) if sprite else None
    if not got:
        return None
    out = f"wheel_{re.sub(r'[^a-z0-9]+', '_', name)}.webp"
    got[2].resize((256, 256), Image.LANCZOS).save(TMP / 'tex' / out, 'WEBP', quality=90)
    return out


def menus():
    """The building plan's wheel in the game's order, and the hammer's upgrade icons."""
    file, found = roots('prefabs')
    plan, upgrades = [], {}
    for kind, planner, _ in game.components(found[PLANNER].read_typetree(), file):
        for ref in planner.get('buildableList', []) if kind == 'Planner' else []:
            o, home = game.follow(ref, file)
            if o.type.name != 'GameObject':
                o, home = game.follow(o.read_typetree()['m_GameObject'], home)
            go = o.read_typetree()
            info = next(x['info'] for _, x, _ in game.components(go, home) if 'info' in x)
            name = go['m_Name'].split('/')[-1].replace('.prefab', '')
            name = RENAMED.get(name, name)
            plan.append({'type': name, 'name': info['name']['legacyEnglish'], 'order': info['order'], 'text': info['description']['legacyEnglish'], 'icon': save_icon(info['icon'], home, name)})
            if name == 'wall':
                tr = next(x for k, x, _ in game.components(go, home) if k == 'Transform')
                for _, x, _ in (c for child in [go, *children(tr, home)] for c in game.components(child, home)):
                    grade, g_home = game.tree(x['gradeBase'], home) if 'gradeBase' in x else (None, None)
                    if grade and grade['m_Name'] in GRADES and grade['upgradeMenu']['icon']['m_PathID']:
                        menu = grade['upgradeMenu']
                        upgrades[GRADES[grade['m_Name']]] = {'name': menu['name']['legacyEnglish'], 'text': menu['description']['legacyEnglish'],
                                                             'icon': save_icon(menu['icon'], g_home, f"upgrade {grade['m_Name']}")}
    for key, bundle in list(game.bundles.items()):  # the hammer's other two entries have no reference to follow, so find them by name
        for name in bundle.files if key.startswith('textures') else []:
            if len(upgrades) == 6 or name.endswith(('.resS', '.resource')):
                continue
            f = game.open_file(name)
            for o in f.objects.values():
                if o.type.name == 'Sprite' and o.peek_name() in ('rotate', 'demolish'):
                    upgrades[o.peek_name()] = {'icon': save_sprite(o.read_typetree(), f, o.peek_name())}
    return sorted(plan, key=lambda p: p['order']), upgrades


def children(tr, file):
    for c in tr['m_Children']:
        t = file.objects[c['m_PathID']].read_typetree()
        go = file.objects[t['m_GameObject']['m_PathID']].read_typetree()
        yield go
        yield from children(t, file)


scene_roots = {}


def roots(scene):
    if scene not in scene_roots:
        file = game.open_file(f'BuildPlayer-AssetScene-{scene}')
        scene_roots[scene] = file, {n: o for o in file.objects.values() if o.type.name == 'GameObject'
                                    and (n := (o.peek_name() or '').lower()).startswith('assets/')}
    return scene_roots[scene]


def ground():
    """The desert's sand: its textures, colour and the metres one tile covers."""
    terrain = game.open_file(next(n for n in game.bundles['content'].files if not n.endswith(('.resS', '.resource'))))
    sand = next((s for o in terrain.objects.values() if o.type.name == 'MonoBehaviour' and 2000 < o.byte_size < 9000 and (o.peek_name() or '').lower() == 'terrain4'
                 for s in o.read_typetree()['Splats'] if s['Name'] == 'Sand'), None)
    paths = {'map': 'assets/content/nature/terrain/texturesource/standard/sand_bc.tga', 'normal': 'assets/content/nature/terrain/texturesource/standard/sand_nrm.tga'}
    found = {}
    for name in [n for k, b in game.bundles.items() if k.startswith('textures') for n in b.files if not n.endswith(('.resS', '.resource'))]:
        file = game.open_file(name)
        listing = next((o for o in file.objects.values() if o.type.name == 'AssetBundle'), None)
        for path, entry in listing.read_typetree()['m_Container'] if listing else []:
            for slot, wanted_path in paths.items():
                if path.lower() == wanted_path:
                    found[slot] = save_texture(entry['asset'], file, slot == 'normal')
        if len(found) == 2:
            break
    if not sand or len(found) < 2:
        print('  the desert sand was not found, so the ground will be a plain colour')
        return None
    return {**found, 'color': [round(sand['AridColor'][k], 4) for k in 'rgb'], 'tile': sand['SplatTiling']}


def main():
    for i in range(5):
        game.bundles[f'textures{i}'] = game.Bundle(game.SHARED / f'textures.{i}.bundle')
    shutil.rmtree(TMP, ignore_errors=True)
    (TMP / 'tex').mkdir(parents=True)
    guids, index, blob = manifest(), {}, io.BytesIO()
    for scene, prefabs in wanted.items():
        file, found = roots(scene)
        for prefab, name in prefabs.items():
            if prefab not in found:
                print('  no model in the game for', name)
                continue
            prims = []
            collect(found[prefab].read_typetree(), file, np.eye(4), scene, guids, prims)
            if not prims:
                print('  nothing to draw for', name)
                continue
            merged = {}
            for mat, *rest in prims:
                merged.setdefault(mat, []).append(rest)
            index[name] = []
            for mat, group in merged.items():
                base, tris = 0, []
                for p, _, _, t in group:
                    tris.append(t + base)
                    base += len(p)
                arrays = [np.concatenate([g[k] for g in group]).astype('<f4') for k in range(3)]
                faces = np.concatenate(tris).astype('<u4')
                start = blob.tell()
                used, inverse = np.unique(faces, return_inverse=True)  # drop vertices no triangle uses
                for a in arrays:
                    blob.write(np.ascontiguousarray(a[used]).tobytes())
                blob.write(inverse.astype('<u4').tobytes())
                index[name].append({'material': mat, 'vertices': len(used), 'indices': int(faces.size), 'at': start})
    if len(index) < 60:
        raise SystemExit(f'Only {len(index)} models were found, so the existing ones were kept. The game files may have changed layout.')
    plan, upgrades = menus()
    if not plan:
        print('  the building plan was not found, so its wheel will be plain')
    sand = ground()
    (TMP / 'models.bin').write_bytes(blob.getvalue())
    (TMP / 'index.json').write_text(json.dumps({'bin': f'models.bin?{int(time.time())}', 'models': index, 'materials': materials, 'plan': plan, 'upgrades': upgrades, 'ground': sand}, indent=1), 'utf8')
    # swap in only once everything worked
    shutil.rmtree(OUT, ignore_errors=True)
    TMP.rename(OUT)
    size = sum(f.stat().st_size for f in OUT.rglob('*') if f.is_file()) / 1e6
    print(f'Wrote {len(index)} models, {len(materials)} materials and {len(saved)} textures to public/game-assets/ ({size:.0f} MB)')
    if '-v' in sys.argv:
        print('skipped materials:', skipped)
        for k, v in index.items():
            print(k, sum(p['vertices'] for p in v), [p['material'] for p in v])
        for k, v in materials.items():
            print(k, v)


TMP = OUT.with_name('game-assets.new')
if __name__ == '__main__':
    sys.exit(main())
