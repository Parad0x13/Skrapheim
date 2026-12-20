"""Copies the real look of building pieces and deployables from the installed game into public/game-assets/.

These are Facepunch's meshes and textures, for use on this PC only: that folder is git-ignored and should not be
published or shared. Run through tools/update-game-data.bat. Reads the game's files and changes nothing there.

index.json lists every model as primitives { material, vertices, indices, at }. At byte `at` of models.bin come the
positions (3 floats each), normals (3), uvs (2) and then 32-bit indices, already converted to three.js axes.
walk.json holds the collision shapes as public/walk.js uses them: upright blocks [outline, bottom, top], or slopes for roofs and stairs.
"""
import io, json, re, shutil, struct, sys, time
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
ROOF_PARTS = {'roof.full', 'roof.top.line', 'roof.bottom.line'}
# What a roof adds at its sides: an edge where nothing joins it, or a filler towards a neighbouring roof, by angle and shape (the game's ModelConditionTest_RoofLeft and _RoofRight).
# Saved as <roof>.left, or <roof>.left.<angle between them>.<shape of the neighbour>. The neighbour draws its own half.
ROOF_JOIN = re.compile(r'roof\.(?:(left|right)\.line|(straight|\d+)\.(left|right)(?:\.concave\.(square|triangle))?(?:\.far)?(?:\.top)?)')


def roof_join(name):
    m = ROOF_JOIN.fullmatch(name)
    return m and (m[1] or f"{m[3]}.{0 if m[2] == 'straight' else '-' + m[2]}.{m[4] or 'triangle'}")


SHOW = {'garage_door_block_unskinned_closed'}  # switched off in the file, shown by the game's own code
SHOW_OPEN = {'door.garage.metal': {'garage_door_block_unskinned_open'}}  # the same for a door that has a model of its own when open, saved as <name>.open
HALVES = {'hinge_r': 'left', 'hinge_l': 'right'}
# What moves on its own is saved on its own: a double door as its frame, <name>.left and <name>.right, and a ladder hatch as its frame and
# <name>.<one of these>, as it lies when shut. walk.json holds how each of them moves, read from the game's animation.
HATCH = {'metal': ('hinge_hatch', 'slider', 'hinge_cap'), 'armored': ('lowerhatch', 'upperhatch', 'laddermid', 'ladderend')}
moving = lambda n: ('left', 'right') if n.startswith('door.double') else HATCH[n.split('.')[-1]] if n.startswith('hatch') else ()
PARTS = {**HALVES, **{n: n for names in HATCH.values() for n in names}}
ALWAYS = {'ModelConditionTest_Wall', 'ModelConditionTest_FoundationSide'}

wanted = {}  # scene -> prefab path -> model name
for name, (prefab, scene) in game.PIECES.items():
    if not name.startswith(('door', 'bars', 'embrasure', 'hatch')):
        for theirs, ours in GRADES.items():
            path = prefab.replace('.prefab', f'.{theirs}.prefab')
            if name == 'floor.triangle.frame' and theirs != 'metal': # the game names these the other way round, except the metal one
                path = prefab.replace('floor.triangle.frame.prefab', f'floor.triangle.{theirs}.frame.prefab')
            wanted.setdefault(scene, {})[path] = f'{name}.{ours}'
for theirs, ours in (('wood', 'wood'), ('metal', 'metal'), ('toptier', 'armored')):
    wanted['prefabs'][f'assets/prefabs/building/door.hinged/door.hinged.{theirs}.prefab'] = f'door.{ours}'
    wanted['prefabs'][game.DOUBLE.format(theirs)] = f'door.double.{ours}'
    wanted['prefabs'][game.BARS.format(theirs)] = f'bars.{ours}'
for name, grades in game.HATCHES.items():
    for ours, prefab in grades.items():
        wanted['prefabs'][prefab] = f'{name}.{ours}'
for name in ('door.garage', 'embrasure.h', 'embrasure.v'):
    wanted['prefabs'][game.PIECES[name][0]] = f'{name}.metal'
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


def clip_frames(clip, names):
    """An animation as one { object name: local matrix } for every 1/30 s."""
    m = clip['m_MuscleClip']
    d = m['m_Clip']['data']
    s, dense, fixed = d['m_StreamedClip'], d['m_DenseClip'], d['m_ConstantClip']['data']
    raw, at, keys = struct.pack(f'<{len(s["data"])}I', *s['data']), 0, {}
    while at + 8 <= len(raw):
        t, count = struct.unpack_from('<fi', raw, at)
        at += 8
        for _ in range(count):
            i, *curve = struct.unpack_from('<i4f', raw, at)
            at += 20
            keys.setdefault(i, []).append((t, *curve))

    def value(i, t):
        if i < s['curveCount']:
            from_, a, b, c, v = [k for k in keys[i] if k[0] <= t][-1]
            u = max(0, t - max(from_, 0)) if from_ > -1e30 else 0
            return ((a * u + b) * u + c) * u + v
        i -= s['curveCount']
        if i < dense['m_CurveCount']:
            return dense['m_SampleArray'][min(round(t * dense['m_SampleRate']), dense['m_FrameCount'] - 1) * dense['m_CurveCount'] + i]
        return fixed[i - dense['m_CurveCount']]
    where, n = {}, 0
    for b in clip['m_ClipBindingConstant']['genericBindings']:
        if b['typeID'] == 4 and b['attribute'] in (1, 2, 3):
            where.setdefault(names[b['path']].split('/')[-1].lower(), {})[b['attribute']] = n
        n += {1: 3, 2: 4, 3: 3, 4: 3}.get(b['attribute'], 1) if b['typeID'] == 4 else 1
    out = []
    for k in range(round(m['m_StopTime'] * 30) + 1):
        pick = lambda i, axes: {a: value(i + j, k / 30) for j, a in enumerate(axes)}
        out.append({name: {key: pick(at[a], axes) for a, key, axes in ((1, 'm_LocalPosition', 'xyz'), (2, 'm_LocalRotation', 'xyzw')) if a in at} for name, at in where.items() if name})
    return out


def animation(go, file):
    """How a prefab opens and closes: { 'open': frames, 'close': frames }, from its Animator."""
    tr = next(x for k, x, _ in game.components(go, file) if k == 'Transform')
    for child in [go, *children(tr, file)]:
        for c in child['m_Component']:
            o = file.objects[c['component']['m_PathID']]
            if o.type.name == 'Animator':
                a = o.read_typetree()
                control, home = game.tree(a['m_Controller'], file)
                names = {**dict(control['m_TOS']), **dict(game.tree(a['m_Avatar'], file)[0]['m_TOS'])}
                clips = [game.tree(x, home)[0] for x in control['m_AnimationClips']]
                return {x['m_Name'].lower(): clip_frames(x, names) for x in clips}


def posed(tr, name, pose):
    """The local matrix of an object, as the animation has it when it moves it."""
    if not pose or name not in pose:
        return matrix(tr)
    q = pose[name].get('m_LocalRotation', tr['m_LocalRotation'])
    size = sum(v * v for v in q.values()) ** .5
    return matrix({**tr, **pose[name], 'm_LocalRotation': {a: v / size for a, v in q.items()}})


def places(go, file, pose):
    """Where every object under a prefab is, by name."""
    out = {}

    def walk(go, parent, top):
        tr = next(x for k, x, _ in game.components(go, file) if k == 'Transform')
        name = go['m_Name'].lower()
        out[name] = world = parent @ (np.eye(4) if top else posed(tr, name, pose))
        for c in tr['m_Children']:
            t = file.objects[c['m_PathID']].read_typetree()
            walk(file.objects[t['m_GameObject']['m_PathID']].read_typetree(), world, False)
    walk(go, np.eye(4), True)
    return out


def moves(go, file, parts, frames):
    """For every frame and part: its move from where it lies when shut, as [x, y, z, qx, qy, qz, qw] in our axes."""
    flip, out = np.diag([1, 1, -1, 1]), {}
    rest = places(go, file, frames['open'][0])
    for way, list_ in frames.items():
        out[way] = []
        for pose in list_:
            now, row = places(go, file, pose), []
            for p in parts:
                m = flip @ now[p] @ np.linalg.inv(rest[p]) @ flip
                r = m[:3, :3]
                w, v = np.linalg.eigh(np.array([[r[0, 0] - r[1, 1] - r[2, 2], 0, 0, 0], [r[0, 1] + r[1, 0], r[1, 1] - r[0, 0] - r[2, 2], 0, 0],
                                                [r[0, 2] + r[2, 0], r[1, 2] + r[2, 1], r[2, 2] - r[0, 0] - r[1, 1], 0],
                                                [r[2, 1] - r[1, 2], r[0, 2] - r[2, 0], r[1, 0] - r[0, 1], r[0, 0] + r[1, 1] + r[2, 2]]]) / 3)
                q = v[:, -1]
                before = out[way][-1][len(row)][3:] if out[way] else [0, 0, 0, 1]
                row.append([round(float(x), 4) + 0.0 for x in [*m[:3, 3], *(q if q @ before >= 0 else -q)]])  # the same way round as the frame before
            out[way].append(row)
    return out


def streamed(info):
    view = next((b.files[n] for b in game.bundles.values() for n in [info['path'].split('/')[-1]] if n in b.files), None)
    return bytes(view[info['offset']:info['offset'] + info['size']]) if view is not None else None


meshes, skins = {}, {}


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
        if h.m_BoneIndices:  # these meshes are stiff: every point follows one object
            skins[key] = [(b[int(np.argmax(w))] if w else b[0]) if isinstance(b, (list, tuple)) else b for b, w in zip(h.m_BoneIndices, h.m_BoneWeights or [None] * len(h.m_BoneIndices))]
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


def collect(go, file, parent, scene, guids, out, depth=0, show=SHOW, half=None, join=None, pose=None):
    """Adds every visible mesh under a prefab to out as (material, positions, normals, uvs, triangles)."""
    skip = set()  # renderers that only belong to lower levels of detail
    where = pose and places(go, file, pose)

    def walk(go, parent, top, own=None):
        own = PARTS.get(go['m_Name'].lower(), own) if half else None
        parts = [(file.objects[c['component']['m_PathID']], c['component']['m_PathID']) for c in go['m_Component']]
        trees = [(o.type.name, o.read_typetree(), pid) for o, pid in parts if o.type.name in
                 ('Transform', 'MeshFilter', 'MeshRenderer', 'SkinnedMeshRenderer', 'MonoBehaviour', 'LODGroup')]
        tr = next((x for k, x, _ in trees if k == 'Transform'), None)
        if tr is None or not (go['m_IsActive'] or top or go['m_Name'] in show):
            return
        world = parent @ (np.eye(4) if top else posed(tr, go['m_Name'].lower(), pose))
        mesh = renderer = None
        condition, tests = None, set()
        for kind, x, pid in trees:
            if kind == 'MeshFilter' and x['m_Mesh']['m_PathID']:
                mesh = x['m_Mesh']
            elif kind == 'MeshRenderer':
                renderer = (x, pid)
            elif kind == 'SkinnedMeshRenderer' and where and not re.search(r'lod[_ ]?([1-9])$', go['m_Name'].lower()):
                skinned(x, where)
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
        if condition and depth < 3 and (roof_join(name) == join if join else tests <= ALWAYS or name in ROOF_PARTS):
            for other in ('prefabs', 'props.other', 'props.common', 'bootstrap'):
                f2, found = roots(other)
                if condition in found:
                    collect(found[condition].read_typetree(), f2, world, other, guids, out, depth + 1)
                    break
            else:
                print('  not found:', condition)
        lower = re.search(r'lod[_ ]?([1-9])$', name)
        if mesh and renderer and not join and not lower and (not half or half == (own or 'frame')) and not re.search(r'gib|preview|collision|shadow|originflare' if show is not SHOW else r'_open_|gib|preview|collision|shadow|originflare', name):
            pending.append((mesh, renderer, world))
        for c in tr['m_Children']:
            child = file.objects[c['m_PathID']].read_typetree()
            walk(file.objects[child['m_GameObject']['m_PathID']].read_typetree(), world, False, own)

    def skinned(r, where):
        """A mesh hung on moving objects: takes the triangles that belong to this half."""
        _, pos, nor, uv, subs = load_mesh(r['m_Mesh'], file)
        mesh = game.follow(r['m_Mesh'], file)[0]
        names = [file.objects[file.objects[b['m_PathID']].read_typetree()['m_GameObject']['m_PathID']].peek_name().lower() for b in r['m_Bones']]
        bind = [np.array([[getattr(b, f'e{i}{k}') for k in range(4)] for i in range(4)]) for b in mesh.read().m_BindPose]
        bone = np.array(skins[id(mesh)])
        to = [where[n] @ b for n, b in zip(names, bind)]
        p = np.array([to[b][:3, :3] @ v + to[b][:3, 3] for b, v in zip(bone, pos)]) * [1, 1, -1]
        n = np.array([to[b][:3, :3] @ v for b, v in zip(bone, nor)]) * [1, 1, -1]
        mine = np.array([PARTS.get(names[b], 'frame') == half for b in bone])
        for i, tri in enumerate(subs):
            tri = tri[mine[tri].all(1)]
            mat = use_material(r['m_Materials'][min(i, len(r['m_Materials']) - 1)], file) if len(tri) else None
            if mat:
                out.append((mat, p, n, uv, tri[:, ::-1]))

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


# What each layer's collision shapes are for. Walls, doors and deployables stop everything; a shape of the other two only stops people walking, or building.
HIT_LAYERS = {21: 'solid', 8: 'solid', 28: 'move', 29: 'build'}
BOX = np.array([[x, y, z] for x in (-.5, .5) for y in (-.5, .5) for z in (-.5, .5)]), np.array([[0, 1, 3], [0, 3, 2], [4, 6, 7], [4, 7, 5], [0, 4, 5], [0, 5, 1], [2, 3, 7], [2, 7, 6], [0, 2, 6], [0, 6, 4], [1, 5, 7], [1, 7, 3]])


def rounded(radius, height, axis):
    """A sphere or a capsule as a mesh."""
    rings, around, straight = 8, 16, max(height / 2 - radius, 0)
    v, t = [], []
    for i in range(rings + 2):
        up = i > rings // 2
        a = np.pi * (i - up) / rings - np.pi / 2
        for k in range(around):
            b = 2 * np.pi * k / around
            p = [radius * np.cos(a) * np.cos(b), radius * np.sin(a) + (straight if up else -straight), radius * np.cos(a) * np.sin(b)]
            v.append(np.roll(p, axis - 1))
    for i in range(rings + 1):
        for k in range(around):
            a, b = i * around + k, i * around + (k + 1) % around
            t += [[a, b, a + around], [b, b + around, a + around]]
    return np.array(v), np.array(t)


def hits(go, file, parent, guids, out, depth=0, half=None, join=None, opened=False, pose=None):
    """Adds the game's own collision shapes under a prefab to out as (kind, name, points, triangles), chosen like the meshes in collect()."""
    def walk(go, parent, top, own=None):
        name = go['m_Name'].lower()
        own = PARTS.get(name, own) if half else None
        parts = list(game.components(go, file))
        tr = next((x for k, x, _ in parts if k == 'Transform'), None)
        if tr is None or not (go['m_IsActive'] or top):
            return
        world = parent @ (np.eye(4) if top else posed(tr, name, pose))
        condition, tests = None, set()
        for k, x, _ in parts:
            if k == 'ConditionalModel':
                condition = guids.get(x['prefab']['guid'])
            elif k.startswith('ModelConditionTest'):
                tests.add(k)
        if condition and depth < 3 and (roof_join(name) == join if join else tests <= ALWAYS or name in ROOF_PARTS):
            f2, found = roots('prefabs')
            if condition in found:
                hits(found[condition].read_typetree(), f2, world, guids, out, depth + 1)
        kind = HIT_LAYERS.get(go['m_Layer']) or ('solid' if pose and go['m_Layer'] == 0 else None)  # parts of the armored triangle hatch are on the default layer
        rolled = opened and re.fullmatch(r'(closed)?collider\d*', name)  # a garage door's panels are up in its roller
        if kind and not join and not rolled and (not half or half == (own or 'frame') or (half == 'all' and own)):
            for k, x, _ in parts:
                if not k.endswith('Collider') or x.get('m_IsTrigger') or not x.get('m_Enabled', True):
                    continue
                center = np.array([x['m_Center'][a] for a in 'xyz']) if 'm_Center' in x else 0
                if k == 'BoxCollider':
                    v, t = BOX[0] * [x['m_Size'][a] for a in 'xyz'] + center, BOX[1]
                elif k in ('SphereCollider', 'CapsuleCollider'):
                    v, t = rounded(x['m_Radius'], x.get('m_Height', 0), x.get('m_Direction', 1))
                    v = v + center
                elif k == 'MeshCollider' and (got := load_mesh(x['m_Mesh'], file)):
                    v, t = got[1], np.concatenate(got[4])
                else:
                    continue
                out.append((kind, name, (v @ world[:3, :3].T + world[:3, 3]) * [1, 1, -1], t[:, ::-1]))
        for c in tr['m_Children']:
            child = file.objects[c['m_PathID']].read_typetree()
            walk(file.objects[child['m_GameObject']['m_PathID']].read_typetree(), world, False, own)
    walk(go, parent, True)


def cut(p, t, y):
    """The line pieces where a level plane cuts a mesh, as [[x, z], [x, z]], all running the same way around it."""
    out = []
    for tri in p[t]:
        pts = {}
        for a, b in ((0, 1), (1, 2), (2, 0)):
            ya, yb = tri[a][1] - y, tri[b][1] - y
            if ya * yb < 0:
                q = tri[a] + (tri[b] - tri[a]) * (ya / (ya - yb))
                pts[ya < 0] = (q[0], q[2])
        if len(pts) == 2 and np.hypot(pts[True][0] - pts[False][0], pts[True][1] - pts[False][1]) > 1e-5:
            out.append((pts[True], pts[False]))
    return out


def hull(points):
    """The convex outline around points, without those within 5 mm of a side."""
    pts, cross = sorted(set(points)), lambda o, a, b: (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    def half(pts):
        out = []
        for q in pts:
            while len(out) > 1 and cross(out[-2], out[-1], q) <= 0:
                out.pop()
            out.append(q)
        return out[:-1]
    loop = half(pts) + half(pts[::-1])
    i = 0
    while len(loop) > 4 and i < len(loop):
        a, b, c = loop[i - 1], loop[i], loop[(i + 1) % len(loop)]
        if abs(cross(a, b, c)) / (np.hypot(c[0] - a[0], c[1] - a[1]) or 1) < .005:
            loop.pop(i)
        else:
            i += 1
    return loop


def area(lines):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in lines) / 2


def convex_loops(lines):
    """One outline for every separate part of a cut, when all of them are convex; otherwise None."""
    key, near = lambda q: (round(q[0] / .003), round(q[1] / .003)), {}
    def top(k):
        while near.setdefault(k, k) != k:
            k = near[k]
        return k
    for a, b in lines:
        near[top(key(a))] = top(key(b))
    groups = {}
    for l in lines:
        groups.setdefault(top(key(l[0])), []).append(l)
    areas = [area(g) for g in groups.values()]
    if min(areas) < 0 < max(areas):  # a hole
        return None
    loops = [hull([q for l in g for q in l]) for g in groups.values()]
    if any(len(h) < 3 or abs(abs(area(list(zip(h, h[1:] + h[:1])))) - abs(a)) > .02 * abs(a) + 1e-5 for h, a in zip(loops, areas)):
        return None
    return loops


def boxes(lines):
    """Fills a cut with rectangles: exact when its sides run along x and z, close otherwise."""
    grid = []
    slanted = any(min(abs(a[0] - b[0]), abs(a[1] - b[1])) > .01 for a, b in lines)
    for i in (0, 1):
        marks = []
        for v in sorted(q[i] for l in lines for q in l):
            if not marks or v - marks[-1] > .015:
                marks.append(v)
        if slanted:
            marks = [m + (n - m) * k / c for m, n in zip(marks, marks[1:]) for c in [max(1, int(np.ceil((n - m) / .08)))] for k in range(c)] + marks[-1:]
        grid.append(marks)
    gx, gz = grid
    full = np.zeros((len(gx) - 1, len(gz) - 1), bool)
    for k in range(len(gz) - 1):
        for share in (.5, .3, .7, .1, .9): # a mesh may have small gaps: then a row would count as full all the way to its side
            z = gz[k] + (gz[k + 1] - gz[k]) * share
            crossings = [(a[0] + (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]), 1 if b[1] > z else -1) for a, b in lines if (a[1] > z) != (b[1] > z)]
            if sum(way for _, way in crossings) == 0:
                full[:, k] = [sum(way for x, way in crossings if x > (m + n) / 2) != 0 for m, n in zip(gx, gx[1:])]  # overlapping boards both count
                break
        else:
            full[:, k] = full[:, k - 1] if k else False
    out = []
    while full.any():
        i, k = np.argwhere(full)[0]
        n = k
        while n < full.shape[1] and full[i, n]:
            n += 1
        m = i
        while m < full.shape[0] and full[m, k:n].all():
            m += 1
        full[i:m, k:n] = False
        out.append([(gx[i], gz[k]), (gx[m], gz[k]), (gx[m], gz[n]), (gx[i], gz[n])])
    return out


def upright(p, t):
    """A collision mesh as upright blocks [[[x, z], ...], bottom, top], which is what the walking physics bumps into."""
    levels = []
    for y in sorted(p[:, 1]):
        if not levels or y - levels[-1] > .015:
            levels.append(float(y))
    out = []
    for lo, hi in zip(levels, levels[1:]):
        size = lambda at: np.array([f([q[i] for l in at for q in l]) for f in (min, max) for i in (0, 1)]) if at else np.zeros(4)
        low, high = cut(p, t, lo + (hi - lo) * .02 + 1e-5), cut(p, t, hi - (hi - lo) * .02 - 1e-5)
        parts = max(1, int(np.ceil((hi - lo) / .2))) if np.abs(size(low) - size(high)).max() > .02 else 1
        for n in range(parts):
            a, b = lo + (hi - lo) * n / parts, lo + (hi - lo) * (n + 1) / parts
            lines = cut(p, t, (a + b) / 2 + 1.37e-5)
            for poly in (convex_loops(lines) or boxes(lines)) if lines else []:
                poly = [[round(float(x), 3), round(float(z), 3)] for x, z in poly]
                under = next((o for o in out if abs(o[2] - a) < .005 and o[0] == poly), None)
                if under:
                    under[2] = b
                else:
                    out.append([poly, a, b])
    return [[poly, round(a, 3), round(b, 3)] for poly, a, b in out]


def walk_shape(name, solid):
    """What stops someone on foot: { blocks } from upright(), or for roofs and stairs { slopes }, triangles."""
    if name.startswith(('roof', 'stairs')): # stairs have a smooth shape for walking; a roof's ragged lower edge is left out
        kind = 'move' if name.startswith('stairs') else 'solid'
        return {'slopes': [[[round(float(c), 3) for c in p[i]] for i in tri] for k, n, p, t in solid if k == kind and 'bottom.line' not in n for tri in t]}
    return {'blocks': [b for k, _, p, t in solid if k != 'build' for b in upright(p, t)]}


def main():
    for i in range(5):
        game.bundles[f'textures{i}'] = game.Bundle(game.SHARED / f'textures.{i}.bundle')
    shutil.rmtree(TMP, ignore_errors=True)
    (TMP / 'tex').mkdir(parents=True)
    guids, index, shapes, steps, blob = manifest(), {}, {}, {}, io.BytesIO()
    for scene, prefabs in wanted.items():
        file, found = roots(scene)
        opened = [(p, f'{n}.open', SHOW_OPEN[n]) for p, n in prefabs.items() if n in SHOW_OPEN]
        halves = [(p, f'{n}.{h}', SHOW, h) for p, n in prefabs.items() for h in moving(n)]
        joins = []
        for p, n in prefabs.items():
            if n.startswith('roof') and p in found:
                tr = next(x for k, x, _ in game.components(found[p].read_typetree(), file) if k == 'Transform')
                names = [file.objects[file.objects[c['m_PathID']].read_typetree()['m_GameObject']['m_PathID']].peek_name() for c in tr['m_Children']]
                joins += [(p, f'{n}.{j}', SHOW, None, j) for j in sorted({roof_join(c) for c in names} - {None})]
        for prefab, name, show, half, join in [(p, n, SHOW, 'frame' if moving(n) else None, None) for p, n in prefabs.items()] + [(*o, None, None) for o in opened] + [(*h, None) for h in halves] + joins:
            if prefab not in found:
                print('  no model in the game for', name)
                continue
            solid = []
            root = found[prefab].read_typetree()
            frames = animation(root, file) if name.startswith('hatch') else None
            shut = frames and frames['open'][0]
            hits(root, file, np.eye(4), guids, solid, half=half, join=join, opened=name.endswith('.open'), pose=shut)
            for kind in sorted({s[0] for s in solid}):
                base, points, faces = 0, [], []
                for _, _, p, t in (s for s in solid if s[0] == kind):
                    points.append(p)
                    faces.append(t + base)
                    base += len(p)
                start, points, faces = blob.tell(), np.concatenate(points).astype('<f4'), np.concatenate(faces).astype('<u4')
                blob.write(points.tobytes() + faces.tobytes())
                shapes.setdefault(name, []).append({'kind': kind, 'vertices': len(points), 'indices': int(faces.size), 'at': start})
            steps[name] = walk_shape(name, solid)
            if name.startswith('hatch') and half == 'frame':  # its lid, shut and hanging open
                steps[name]['parts'], steps[name]['moves'] = moving(name), moves(root, file, moving(name), frames)
                for state, pose in (('shut', shut), ('open', frames['open'][-1])):
                    lid = []
                    hits(root, file, np.eye(4), guids, lid, half='all', pose=pose)
                    steps[f'{name}.{state}'] = walk_shape(name, lid)
            prims = []
            collect(root, file, np.eye(4), scene, guids, prims, show=show, half=half, join=join, pose=shut)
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
    (TMP / 'walk.json').write_text(json.dumps(steps, separators=(',', ':')))
    (TMP / 'index.json').write_text(json.dumps({'bin': f'models.bin?{int(time.time())}', 'models': index, 'hits': shapes, 'materials': materials, 'plan': plan, 'upgrades': upgrades, 'ground': sand}, indent=1), 'utf8')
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
