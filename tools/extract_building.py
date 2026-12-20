"""Reads building data from the installed game and writes public/building-data.js.

Run tools/update-game-data.bat after a game update. Only reads files on disk: it never touches the running
game and changes nothing in the game folder.

The game's bundles are uncompressed Unity files that describe their own layout, so they are read in place
through mmap instead of being loaded whole (they are several GB).

Unity is left-handed and three.js is right-handed, so z is negated on the way out (and x, y of quaternions).
"""
import datetime, json, mmap, os, re, struct, sys
from pathlib import Path

import lz4.block
from UnityPy import Environment
from UnityPy.files import SerializedFile
from UnityPy.streams import EndianBinaryReader

GAME = Path(os.environ.get('RUST_DIR', 'C:/Program Files (x86)/Steam/steamapps/common/Rust'))
SHARED = GAME / 'Bundles' / 'shared'
OUT = Path(__file__).resolve().parent.parent / 'public' / 'building-data.js'

# our name: (game prefab, scene it is stored in)
CORE = 'assets/prefabs/building core/{0}/{0}.prefab'
PIECES = {n: (CORE.format(n), 'prefabs') for n in (
    'foundation', 'foundation.triangle', 'wall', 'wall.doorway', 'wall.window', 'wall.frame', 'wall.half', 'wall.low',
    'floor', 'floor.triangle', 'floor.frame', 'floor.triangle.frame', 'roof', 'roof.triangle')}
PIECES['stairs.l'] = ('assets/prefabs/building core/stairs.l/block.stair.lshape.prefab', 'prefabs')
PIECES['stairs.u'] = ('assets/prefabs/building core/stairs.u/block.stair.ushape.prefab', 'prefabs')
PIECES['door'] = ('assets/prefabs/building/door.hinged/door.hinged.metal.prefab', 'prefabs')
PIECES['door.garage'] = ('assets/prefabs/building/wall.frame.garagedoor/wall.frame.garagedoor.prefab', 'prefabs')
DOUBLE = 'assets/prefabs/building/door.double.hinged/door.double.hinged.{0}.prefab'
PIECES['door.double'] = (DOUBLE.format('metal'), 'prefabs')
BARS = 'assets/prefabs/building/wall.window.bars/wall.window.bars.{0}.prefab'
PIECES['bars'] = (BARS.format('metal'), 'prefabs')
for ours, theirs in (('h', 'a'), ('v', 'b')):  # horizontal and vertical
    PIECES[f'embrasure.{ours}'] = (f'assets/prefabs/building/wall.window.embrasure/shutter.metal.embrasure.{theirs}.prefab', 'prefabs')
HATCHES = {'hatch': {'metal': 'floor.ladder.hatch/floor.ladder.hatch', 'armored': 'floor.ladder.hatch.toptier/floor.ladder.hatch.toptier'},
           'hatch.triangle': {'metal': 'floor.triangle.ladder.hatch/floor.triangle.ladder.hatch', 'armored': 'floor.ladder.hatch.toptier/floor.triangle.ladder.hatch.toptier'}}
HATCHES = {n: {g: f'assets/prefabs/building/{p}.prefab' for g, p in v.items()} for n, v in HATCHES.items()}
for n, v in HATCHES.items():
    PIECES[n] = (v['metal'], 'prefabs')
# stairs keep their collision shape in the prefab of each grade
MESHES = {n: p.replace('.prefab', '.stone.prefab') for n, (p, _) in PIECES.items() if n.startswith('stairs')}
ITEMS = {
    'cupboard': ('assets/prefabs/deployable/tool cupboard/cupboard.tool.deployed.prefab', 'prefabs'),
    'box.small': ('assets/prefabs/deployable/woodenbox/woodbox_deployed.prefab', 'prefabs'),
    'workbench': ('assets/prefabs/deployable/tier 1 workbench/workbench1.deployed.prefab', 'prefabs'),
    'box.large': ('assets/prefabs/deployable/large wood storage/box.wooden.large.prefab', 'bootstrap'),
    'furnace': ('assets/prefabs/deployable/furnace/furnace.prefab', 'bootstrap'),
    'autoturret': ('assets/prefabs/npc/autoturret/autoturret_deployed.prefab', 'prefabs'),
    'guntrap': ('assets/prefabs/deployable/single shot trap/guntrap.deployed.prefab', 'prefabs'),
    'sleepingbag': ('assets/prefabs/deployable/sleeping bag/sleepingbag_leather_deployed.prefab', 'bootstrap'),
}
WALLS, BLOCKS = 1 << 21, 1 << 29  # the game's Construction and Prevent Building layers: building pieces, and what deployables keep others out with
GRADES = {'twigs': 'twig', 'wood': 'wood', 'stone': 'stone', 'metal': 'metal', 'toptier': 'armored'}
RECIPES = ['cupboard.tool', 'box.wooden', 'box.wooden.large', 'workbench1', 'furnace', 'autoturret', 'sleepingbag',
           'door.hinged.wood', 'door.hinged.metal', 'door.hinged.toptier', 'wall.frame.garagedoor',
           'door.double.hinged.wood', 'door.double.hinged.metal', 'door.double.hinged.toptier',
           'wall.window.bars.wood', 'wall.window.bars.metal', 'wall.window.bars.toptier',
           'shutter.metal.embrasure.a', 'shutter.metal.embrasure.b',
           'floor.ladder.hatch', 'floor.ladder.hatch.toptier', 'floor.triangle.ladder.hatch', 'floor.triangle.ladder.hatch.toptier', 'guntrap']
DAMAGE = ('Generic Hunger Thirst Cold Drowned Heat Bleeding Poison Suicide Bullet Slash Blunt Fall Radiation Bite Stab '
          'Explosion RadiationExposure ColdExposure Decay ElectricShock Arrow AntiVehicle Collision Fun_Water BeeSting '
          'Paintball Cannon').split()  # order of the game's DamageType enum, read from global-metadata.dat


class Bundle:
    """The index of a UnityFS file, plus a zero-copy view of each file inside it."""
    def __init__(self, path):
        f = open(path, 'rb')

        def cstr():
            s = b''
            while (c := f.read(1)) != b'\0':
                s += c
            return s.decode()
        if cstr() != 'UnityFS':
            raise SystemExit(f'{path} is not a Unity bundle')
        version = struct.unpack('>I', f.read(4))[0]
        cstr(), cstr()
        size, packed, unpacked, flags = struct.unpack('>QIII', f.read(20))
        if version >= 7:
            f.seek((f.tell() + 15) & ~15)
        start = f.tell()
        if flags & 0x80:
            f.seek(size - packed)
        info = f.read(packed)
        if flags & 0x3f:
            info = lz4.block.decompress(info, uncompressed_size=unpacked)
        if not flags & 0x80:
            start = f.tell()
        if flags & 0x200:
            start = (start + 15) & ~15
        at = 16
        count, = struct.unpack_from('>I', info, at)
        at += 4
        for i in range(count):
            if struct.unpack_from('>IIH', info, at + i * 10)[2] & 0x3f:
                raise SystemExit(f'{path} is compressed now. This tool needs updating to unpack it.')
        at += count * 10
        count, = struct.unpack_from('>I', info, at)
        at += 4
        self.files = {}
        view = memoryview(mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ))
        for _ in range(count):
            off, length, _flags = struct.unpack_from('>QQI', info, at)
            end = info.index(b'\0', at + 20)
            self.files[info[at + 20:end].decode()] = view[start + off:start + off + length]
            at = end + 1


bundles = {n: Bundle(SHARED / f'{n}.bundle') for n in ('assetscenes', 'content', 'items.preload')}
opened = {}


def open_file(name):
    if name not in opened:
        view = next((b.files[name] for b in bundles.values() if name in b.files), None)
        opened[name] = view and SerializedFile(EndianBinaryReader(view), Environment(), name)
    return opened[name]


def follow(ref, home):
    """The object a reference points at, as (object, file), or (None, None) when it lives elsewhere."""
    if not ref or not ref['m_PathID']:
        return None, None
    file = home if ref['m_FileID'] == 0 else open_file(home.externals[ref['m_FileID'] - 1].path.split('/')[-1])
    return (file.objects[ref['m_PathID']], file) if file else (None, None)


def tree(ref, home):
    o, file = follow(ref, home)
    return (o.read_typetree(), file) if o else (None, None)


def components(go, file):
    for c in go['m_Component']:
        o = file.objects[c['component']['m_PathID']]
        if o.type.name == 'MonoBehaviour':
            x = o.read_typetree()
            script, _ = tree(x['m_Script'], file)
            yield script['m_ClassName'] if script else '?', x, o
        elif o.type.name in ('Transform', 'BoxCollider', 'MeshCollider', 'CapsuleCollider', 'SphereCollider'):
            yield o.type.name, o.read_typetree(), o


def r(x):
    return round(x, 5) + 0.0


def vec(v):
    return [r(v['x']), r(v['y']), r(-v['z'])]


def size(v):
    return [r(v['x']), r(v['y']), r(v['z'])]


def quat(q):
    return [round(a, 7) + 0.0 for a in (-q['x'], -q['y'], q['z'], q['w'])]  # rounding harder makes long chains drift


def box(b):
    return {'c': vec(b['m_Center']), 'e': size(b['m_Extent'])}


def find_roots(scene, wanted):
    file = open_file(f'BuildPlayer-AssetScene-{scene}')
    found = {}
    for o in file.objects.values():
        if o.type.name == 'GameObject' and (name := (o.peek_name() or '').lower()) in wanted:
            found[name] = o.read_typetree()
    return file, found


def mesh_triangles(ref, file):
    """A collision mesh as flat vertex and index lists."""
    o, _ = follow(ref, file)
    vertices, faces = [], []
    for line in o.read().export().splitlines():
        if line.startswith('v '):
            x, y, z = map(float, line.split()[1:4])
            vertices += [r(-x), r(y), r(-z)]  # the OBJ exporter negates x, Unity space needs z negated
        elif line.startswith('f '):
            faces += [int(p.split('/')[0]) - 1 for p in line.split()[1:4]]
    # drop duplicates that only differed by normals
    seen, order, unique = {}, [], []
    for i in range(0, len(vertices), 3):
        k = tuple(vertices[i:i + 3])
        if k not in seen:
            seen[k] = len(seen)
            unique += k
        order.append(seen[k])
    return {'v': unique, 'i': [order[i] for i in faces]}


def socket(kind, x, tr):
    s = {'name': x['socketName'].split('sockets/')[-1], 'p': vec(tr['m_LocalPosition']), 'q': quat(tr['m_LocalRotation'])}
    # nested holders are all at the origin in these prefabs, but the game stores the flattened value, so prefer it
    if any(x['flattenedLocalScale'].values()):
        s['p'], s['q'] = vec(x['flattenedLocalPosition']), quat(x['flattenedLocalRotation'])
    s['male'], s['female'], s['support'] = bool(x['male']), bool(x['female']), r(x['support'])
    if kind == 'ConstructionSocket':
        s['type'] = x['socketType']
        if x['rotationDegrees']:
            s['step'] = x['rotationDegrees']
        if x['femaleDummy']:
            s['dummy'] = True
        if x['femaleNoStability']:
            s['noStability'] = True
    else:
        s['stability'] = True
        s['size'] = size(x['selectSize'])
    return s


def read_piece(go, file):
    out = {'sockets': []}
    grades, protection = {}, None

    def walk(go, top):
        nonlocal protection
        parts = list(components(go, file))
        tr = next(x for k, x, _ in parts if k == 'Transform')
        for kind, x, _ in parts:
            if kind in ('BuildingBlock', 'Door', 'LadderHatch', 'SimpleBuildingBlock') and top:
                out['bounds'] = box(x['bounds'])
            elif kind == 'Construction' and top:
                out['cost'] = r(x['costMultiplier'])
                out['turn'] = turn(x)
            elif kind in ('ConstructionSocket', 'StabilitySocket'):
                out['sockets'].append(socket(kind, x, tr))
            elif kind == 'ConstructionGrade':
                g, home = tree(x['gradeBase'], file)
                if g and g['m_Name'] in GRADES:
                    grades[GRADES[g['m_Name']]] = (g, home)
            elif kind == 'DirectionProperties':
                p, _ = tree(x['extraProtection'], file)
                protection = protect(p)
                # the zone without that protection is a slab behind this direction; pieces without one have no soft side
                if any(x['bounds']['m_Extent'].values()):
                    q = tr['m_LocalRotation']
                    out['hard'] = vec({'x': 2 * (q['x'] * q['z'] + q['w'] * q['y']), 'y': 2 * (q['y'] * q['z'] - q['w'] * q['x']),
                                       'z': 1 - 2 * (q['x'] ** 2 + q['y'] ** 2)})
        if any(k == 'TriggerLadder' for k, _, _ in parts):  # where you can climb once a hatch is open
            out['ladder'] = {'c': vec(tr['m_LocalPosition']), 'e': [v / 2 for v in size(next(x for k, x, _ in parts if k == 'BoxCollider')['m_Size'])]}
        for c in tr['m_Children']:
            child = file.objects[c['m_PathID']].read_typetree()
            walk(file.objects[child['m_GameObject']['m_PathID']].read_typetree(), False)
    walk(go, True)
    return out, grades, protection


def read_mesh(go, file):
    parts = list(components(go, file))
    for kind, x, _ in parts:
        if kind == 'MeshCollider':
            return mesh_triangles(x['m_Mesh'], file)
    for kind, x, _ in parts:
        for c in x['m_Children'] if kind == 'Transform' else []:
            child = file.objects[c['m_PathID']].read_typetree()
            found = read_mesh(file.objects[child['m_GameObject']['m_PathID']].read_typetree(), file)
            if found:
                return found


def protect(p):
    return {DAMAGE[i]: r(a) for i, a in enumerate(p['amounts']) if a and i < len(DAMAGE)} if p else {}


def turn(x):
    """How R turns a placed piece: degrees around y (clockwise from above is negative here) and whether it needs room."""
    by = -x['rotationAmount']['y'] if x['canRotateAfterPlacement'] else 0
    return {'by': r(by), **({'check': True} if x['checkVolumeOnRotate'] else {})}


def read_item(go, file):
    """Outer size, health, the shapes the game keeps clear when you place it (walls, items: what each is checked against) and solid, the shape that keeps others out."""
    out, volumes = {}, []

    def against(x):
        bits = 0 if x['entityMode'] else x['layers']['m_Bits']  # with an entity mode it only minds certain things
        return {**({'walls': True} if bits & WALLS else {}), **({'items': True} if bits & BLOCKS else {})}

    def walk(go, top):
        parts = list(components(go, file))
        tr = next(x for k, x, _ in parts if k == 'Transform')
        for kind, x, _ in parts:
            if go['m_Layer'] == 29 and kind in ('BoxCollider', 'CapsuleCollider') and 'solid' not in out:
                half = {k: v / 2 for k, v in x['m_Size'].items()} if kind == 'BoxCollider' else {'x': x['m_Radius'], 'y': x['m_Height'] / 2, 'z': x['m_Radius']}
                out['solid'] = {'c': [r(a + d) for a, d in zip(vec(x['m_Center']), vec(tr['m_LocalPosition']))], 'e': size(half), **({'round': True} if kind == 'CapsuleCollider' else {})}
            if go['m_Layer'] == 29 and kind == 'SphereCollider' and 'solid' not in out:
                out['solid'] = {'c': [r(a + d) for a, d in zip(vec(x['m_Center']), vec(tr['m_LocalPosition']))], 'e': [r(x['m_Radius'])] * 3, 'round': True}
            if top and 'canRotateAfterPlacement' in x:
                out['turn'] = turn(x)
            if top and 'bounds' in x and 'startHealth' in x:
                out['bounds'], out['health'] = box(x['bounds']), r(x['startHealth'])
            elif kind == 'DeployVolumeOBB':
                b = box(x['bounds'])
                b['c'] = [r(a + d) for a, d in zip(b['c'], vec(tr['m_LocalPosition']))]
                volumes.append({**b, **against(x)})
            elif kind == 'DeployVolumeCapsule':
                c, rad = x['center'], x['radius']
                volumes.append({'c': vec(c), 'e': [r(rad), r(max(x['height'] / 2, rad)), r(rad)], 'round': True, **against(x)})
        for c in tr['m_Children']:
            child = file.objects[c['m_PathID']].read_typetree()
            walk(file.objects[child['m_GameObject']['m_PathID']].read_typetree(), False)
    walk(go, True)
    out['volumes'] = volumes
    return out


def item_costs(ingredients, home):
    cost = []
    for i in ingredients:
        d, _ = tree(i['itemDef'], home)
        if not d:
            raise SystemExit('A build cost points at an item this tool cannot find.')
        cost.append([d['shortname'], r(i['amount'])])
    return cost


def main():
    data = {'pieces': {}, 'items': {}, 'grades': {}, 'recipes': {}}
    for kind, table in (('pieces', PIECES), ('items', ITEMS)):
        for scene in sorted({s for _, s in table.values()}):
            wanted = {p: n for n, (p, s) in table.items() if s == scene}
            file, found = find_roots(scene, wanted)
            for prefab, name in wanted.items():
                if prefab not in found:
                    raise SystemExit(f'Not found in the game files: {prefab}. It may have been renamed by an update.')
                if kind == 'items':
                    data['items'][name] = read_item(found[prefab], file)
                    continue
                data['pieces'][name], grades, protection = read_piece(found[prefab], file)
                if name == 'wall':
                    data['hardSide'] = protection
                    for grade, (g, home) in grades.items():
                        p, _ = tree(g['damageProtecton'], home)  # the game's own spelling
                        data['grades'][grade] = {'health': r(g['baseHealth']), 'cost': item_costs(g['baseCost'], home), 'protection': protect(p)}

    # bars have a prefab, and health, of their own for each material
    bars = {BARS.format(theirs): GRADES[theirs] for theirs in ('wood', 'metal', 'toptier')}
    file, found = find_roots('prefabs', set(bars))
    data['pieces']['bars']['health'] = {ours: r(next(x['startHealth'] for k, x, _ in components(found[p], file) if k == 'SimpleBuildingBlock')) for p, ours in bars.items()}

    file, found = find_roots('prefabs', {p for v in HATCHES.values() for p in v.values()})
    for n, v in HATCHES.items():
        data['pieces'][n]['ladder'] = {ours: read_piece(found[p], file)[0]['ladder'] for ours, p in v.items()}
        data['pieces'][n]['health'] = {ours: r(next(x['startHealth'] for k, x, _ in components(found[p], file) if k == 'LadderHatch')) for ours, p in v.items()}

    embrasures = {PIECES[n][0]: n for n in PIECES if n.startswith('embrasure')}
    file, found = find_roots('prefabs', set(embrasures))
    for p, n in embrasures.items():
        data['pieces'][n]['health'] = {'metal': r(next(x['startHealth'] for _, x, _ in components(found[p], file) if 'startHealth' in x))}

    file, found = find_roots('prefabs', set(MESHES.values()))
    for name, prefab in MESHES.items():
        data['pieces'][name]['mesh'] = read_mesh(found[prefab], file) if prefab in found else None
        if not data['pieces'][name]['mesh']:
            raise SystemExit(f'No collision shape found for {name}.')

    items = open_file(next(n for n in bundles['items.preload'].files if not n.endswith('.resS')))
    by_object = {}
    for o in items.objects.values():
        if o.type.name == 'MonoBehaviour':
            x = o.read_typetree()
            if 'shortname' in x and 'itemid' in x or 'ingredients' in x:
                by_object.setdefault(x['m_GameObject']['m_PathID'], {}).update(x)
    for x in by_object.values():
        if x.get('shortname') in RECIPES and 'ingredients' in x:
            data['recipes'][x['shortname']] = item_costs(x['ingredients'], items)

    missing = [n for n in GRADES.values() if n not in data['grades']] + [n for n in RECIPES if n not in data['recipes']]
    if missing:
        raise SystemExit(f'Missing from the game files: {", ".join(missing)}')
    manifest = (GAME / '../../appmanifest_252490.acf').read_text('utf8', 'ignore')
    data['build'] = re.search(r'"buildid"\s+"(\d+)"', manifest)[1]
    data['read'] = datetime.date.today().isoformat()
    body = ',\n'.join(f'  {json.dumps(k)}: ' + (json.dumps(v) if not isinstance(v, dict) else
                      '{\n' + ',\n'.join(f'    {json.dumps(a)}: {json.dumps(b)}' for a, b in v.items()) + '\n  }') for k, v in data.items())
    OUT.write_text('// Written by tools/extract_building.py from the installed game. Do not edit by hand.\n'
                   '// Metres, y up. c/e: centre and half size of a box. p/q: position and quaternion. v/i: mesh vertices and indices.\n'
                   f'export default {{\n{body}\n}};\n', 'utf8', newline='\n')
    print(f'Wrote {OUT.name}: {len(data["pieces"])} pieces, {len(data["items"])} deployables, {len(data["recipes"])} recipes, game build {data["build"]}')


if __name__ == '__main__':
    sys.exit(main())
