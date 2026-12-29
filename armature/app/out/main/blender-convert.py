# Turns one .fbx or .blend file into a .glb, inside a Blender that Armature starts unseen (main/blender.cjs):
#   blender -b --factory-startup --disable-autoexec ... --python <this> -- <the file> <the .glb to write> <the .json that says what happened>
# It writes only those two files. A .blend is opened with its scripts switched off, and nothing is ever saved. Before it reads anything this Blender gives up
# the right to write outside the folder of the job (lock_down): simulations in a file keep data beside it, or wherever the file says.
import bpy, ctypes, gzip, json, os, re, sys, threading
from ctypes import wintypes as w

source, target, said = sys.argv[sys.argv.index("--") + 1:][:3]
fbx = source.lower().endswith(".fbx")
report = {"blender": bpy.app.version_string, "ok": False, "why": "", "left": []}


def ends_with_armature():
    """Armature holds the other end of this pipe: when it is gone, this Blender goes too."""
    try:
        while os.read(0, 1): pass
    except Exception: pass
    os._exit(9)


threading.Thread(target=ends_with_armature, daemon=True).start()


def step(name): print("@armature " + name, flush=True)


class Refuse(Exception): pass


K, A = ctypes.WinDLL("kernel32", use_last_error=True), ctypes.WinDLL("advapi32", use_last_error=True)
K.GetCurrentProcess.restype = K.CreateFileW.restype = K.CreateJobObjectW.restype = w.HANDLE
K.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, w.LPVOID, w.DWORD, w.DWORD, w.HANDLE]; K.CloseHandle.argtypes = [w.HANDLE]
K.CreateJobObjectW.argtypes = [w.LPVOID, w.LPCWSTR]; K.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, w.LPVOID, w.DWORD]; K.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
A.OpenProcessToken.argtypes = [w.HANDLE, w.DWORD, ctypes.POINTER(w.HANDLE)]; A.SetTokenInformation.argtypes = [w.HANDLE, ctypes.c_int, w.LPVOID, w.DWORD]
A.ConvertStringSidToSidW.argtypes = [w.LPCWSTR, ctypes.POINTER(w.LPVOID)]; A.GetLengthSid.argtypes = [w.LPVOID]
A.ConvertStringSecurityDescriptorToSecurityDescriptorW.argtypes = [w.LPCWSTR, w.DWORD, ctypes.POINTER(w.LPVOID), w.LPVOID]
A.GetSecurityDescriptorSacl.argtypes = [w.LPVOID, ctypes.POINTER(w.BOOL), ctypes.POINTER(w.LPVOID), ctypes.POINTER(w.BOOL)]
A.GetSecurityDescriptorDacl.argtypes = A.GetSecurityDescriptorSacl.argtypes; A.SetNamedSecurityInfoW.argtypes = [w.LPCWSTR, ctypes.c_int, w.DWORD, w.LPVOID, w.LPVOID, w.LPVOID, w.LPVOID]; A.SetNamedSecurityInfoW.restype = w.DWORD


class Label(ctypes.Structure): _fields_ = [("sid", w.LPVOID), ("attributes", w.DWORD)]
class Memory(ctypes.Structure): _fields_ = [("size", w.DWORD), ("load", w.DWORD), ("all", ctypes.c_uint64), ("rest", ctypes.c_uint64 * 6)]
class Limits(ctypes.Structure): _fields_ = [("times", ctypes.c_int64 * 2), ("flags", w.DWORD), ("sets", ctypes.c_size_t * 2), ("processes", w.DWORD), ("affinity", ctypes.c_size_t), ("classes", w.DWORD * 2), ("io", ctypes.c_uint64 * 6), ("process_memory", ctypes.c_size_t), ("others", ctypes.c_size_t * 3)]


def lock_down(folder):
    """This process may from now on write only into the folder of the job, starts no other program and takes at most three quarters of the memory. There is no way back.
    Windows' lowest level, "untrusted": one step above it, "low", there are folders open to every such program (AppData\\LocalLow)."""
    def must(ok, what):
        if not ok: raise Refuse("unsafe: " + what)
    sd, there_, sacl, no, sid, token = w.LPVOID(), w.BOOL(), w.LPVOID(), w.BOOL(), w.LPVOID(), w.HANDLE()
    must(A.ConvertStringSecurityDescriptorToSecurityDescriptorW("S:(ML;OICI;NW;;;S-1-16-0)", 1, ctypes.byref(sd), None) and A.GetSecurityDescriptorSacl(sd, ctypes.byref(there_), ctypes.byref(sacl), ctypes.byref(no)), "label")
    if A.SetNamedSecurityInfoW(folder, 1, 0x10, None, None, None, sacl) != 0: # outside the owner's profile he may change files, but not such a label: the folder is his, so he gives himself the right to
        mine, dacl = w.LPVOID(), w.LPVOID()
        must(A.ConvertStringSecurityDescriptorToSecurityDescriptorW("D:(A;OICI;FA;;;OW)", 1, ctypes.byref(mine), None) and A.GetSecurityDescriptorDacl(mine, ctypes.byref(there_), ctypes.byref(dacl), ctypes.byref(no)), "rights")
        must(A.SetNamedSecurityInfoW(folder, 1, 0x4, None, None, dacl, None) == 0 and A.SetNamedSecurityInfoW(folder, 1, 0x10, None, None, None, sacl) == 0, "folder")
    m = Memory(); m.size = ctypes.sizeof(m); must(K.GlobalMemoryStatusEx(ctypes.byref(m)), "memory")
    job = K.CreateJobObjectW(None, None); limits = Limits(); limits.flags = 0x100 | 0x8; limits.processes = 1; limits.process_memory = m.all // 4 * 3
    must(job and K.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)) and K.AssignProcessToJobObject(job, K.GetCurrentProcess()), "job")
    must(A.ConvertStringSidToSidW("S-1-16-0", ctypes.byref(sid)) and A.OpenProcessToken(K.GetCurrentProcess(), 0x80 | 0x8, ctypes.byref(token)), "token")
    label = Label(sid, 0x20); must(A.SetTokenInformation(token, 25, ctypes.byref(label), ctypes.sizeof(label) + A.GetLengthSid(sid)), "level"); K.CloseHandle(token)


def can_write_beside(file):
    """Whether this process could still make a file in the folder of the owner's file: on a stick or a share without Windows' rights. Nothing is written to find out."""
    h = K.CreateFileW(os.path.dirname(os.path.abspath(file)), 0x2, 7, None, 3, 0x02000000, None)
    if h in (None, w.HANDLE(-1).value): return False
    K.CloseHandle(h); return True


# --- paths to other computers: Windows would sign in there with the owner's name as soon as Blender looks at such a file. Without its rights (lock_down) this process is
# refused such paths as well (shares, not every connection: a plain one to an address would still work, so nothing here may make one; Blender runs with --offline-mode);
# this is the second lock, and it can say what is wrong. Pictures and packed numbers hold every row of bytes sooner or later: only what
# is a whole, plausible path counts ---

HOST = rb'[0-9A-Za-z_][0-9A-Za-z._$@?%~-]{0,254}'
TEXT = rb'(?:[\x20-\x7e]|[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3})'
FAR = rb'(?:(?!//)[\\/]{2,}|[\\/]\?\?[\\/])(?:(?:[?.][\\/]+)?[Uu][Nn][Cc][\\/]+)?'  # \\computer, \\?\UNC\computer and what Windows takes for the same
FAR_BLEND = re.compile(rb'(?<![\x20-\xff])(?=[\\/][\\/?])(?=' + TEXT + rb'{10,1100}\x00)' + FAR + rb'(' + HOST + rb')[\\/]')
FAR_FBX = re.compile(rb'(?<=[SR])(..\x00\x00)((?:[\\/]{2,}|[\\/]\?\?[\\/])(?:(?:[?.][\\/]+)?[Uu][Nn][Cc][\\/]+)?' + HOST + rb'[\\/])', re.S)  # the binary kind: a letter, the length, the text
FAR_FBX_TEXT = re.compile(rb'(?<=")([ \t]*)((?:[\\/]{2,}|[\\/]\?\?[\\/])(?:(?:[?.][\\/]+)?[Uu][Nn][Cc][\\/]+)?' + HOST + rb'[\\/])')
WHOLE = re.compile(TEXT + rb'+')


def far_in_blend():
    """The other computer a .blend points to, or None. Whole paths only: one that a node puts together from pieces is not seen."""
    with open(source, "rb") as f: head = f.read(4)
    if head[:2] == b"\x1f\x8b": f = gzip.open(source, "rb")
    elif head == b"\x28\xb5\x2f\xfd":
        import zstandard
        f = zstandard.ZstdDecompressor().stream_reader(open(source, "rb"), read_across_frames=True, closefd=True)
    else: f = open(source, "rb")
    rest = b""
    with f:
        while True:
            more = f.read(1 << 24)
            if not more: return None
            part = rest + more; m = FAR_BLEND.search(part)
            if m: return m.group(1).decode("ascii").lower()
            rest = part[-2048:]


def without_far(folder):
    """An .fbx that points to other computers is read from a copy in which those paths lead nowhere."""
    with open(source, "rb") as f: data = f.read()
    hit, binary = 0, data.startswith(b"Kaydara FBX Binary")
    def cut(m):
        nonlocal hit
        if binary:
            n = int.from_bytes(m.group(1), "little")
            if n < len(m.group(2)) or not WHOLE.fullmatch(data, m.start(2), m.start(2) + n): return m.group(0)
        hit += 1; return m.group(1) + b"_" * len(m.group(2))
    clean = (FAR_FBX if binary else FAR_FBX_TEXT).sub(cut, data)
    if not hit: return source
    report["left"].append("network"); copy = os.path.join(folder, "clean.fbx")
    with open(copy, "wb") as f: f.write(clean)
    return copy


def lost_beside(folder):
    """A file from another computer was copied into the job's folder: whether it wants pictures or models that lay beside it there."""
    if os.path.dirname(os.path.abspath(source)) != folder: return False
    return any(i.source in {"FILE", "SEQUENCE", "TILED"} and i.users and not i.packed_file and not os.path.exists(bpy.path.abspath(i.filepath)) for i in bpy.data.images) or bool(bpy.data.libraries)


def tell(ok, why=""):
    report["ok"] = ok; report["why"] = why
    with open(said, "w", encoding="utf8") as f: json.dump(report, f)


def run(op, **want):
    """An operator with only the settings this Blender knows."""
    known = {p.identifier for p in op.get_rna_type().properties}
    return op(**{k: v for k, v in want.items() if k in known})


def there(op):
    try: op.get_rna_type(); return True
    except Exception: return False


def geometry(o): return o.type in {"MESH", "CURVE", "SURFACE", "FONT", "META"}


def rig_of(o): return [m.object for m in o.modifiers if m.type == "ARMATURE" and m.object]


def bring_back_what_is_needed():
    """Skeletons and parents of what is seen, also where they are hidden: without them the bones would be left out."""
    layer = bpy.context.view_layer; seen = [o for o in layer.objects if geometry(o) and o.visible_get()]; need = set()
    for o in seen:
        need.update(rig_of(o))
        if o.parent: need.add(o.parent)
    for o in list(need):
        while o.parent: o = o.parent; need.add(o)
    hidden = [o for o in need if not geometry(o) and (o.name not in layer.objects or not o.visible_get())]  # a hidden mesh stays hidden
    if hidden:
        c = bpy.data.collections.new("Needed"); bpy.context.scene.collection.children.link(c)
        for o in hidden: c.objects.link(o); o.hide_viewport = False
        layer.update()
        for o in hidden:
            if o.name in layer.objects: o.hide_set(False)
        layer.update()
    return seen


END = re.compile(r"(_end|_leaf|[ _]?nub)(\.\d+)?$", re.I)


def drop_end_bones():
    """Bones that only mark where the last one ends ("Hand_end"): they move no point and nothing hangs from them."""
    for rig in [o for o in bpy.context.view_layer.objects if o.type == "ARMATURE" and o.visible_get() and o.library is None and o.data.library is None]:
        used = {o.parent_bone for o in bpy.data.objects if o.parent == rig and o.parent_type == "BONE"}
        for o in bpy.data.objects:
            for c in list(o.constraints) + ([c for b in o.pose.bones for c in b.constraints] if o.pose else []): used.add(getattr(c, "subtarget", ""))
            if o.type != "MESH" or rig not in rig_of(o): continue
            marks = {g.index: g.name for g in o.vertex_groups if END.search(g.name)}
            if marks: used |= {marks[g.group] for v in o.data.vertices for g in v.groups if g.group in marks and g.weight > 0}
        ends = [b.name for b in rig.data.bones if b.parent and not b.children and END.search(b.name) and b.name not in used]
        if not ends: continue
        bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode="EDIT")
        for name in ends: rig.data.edit_bones.remove(rig.data.edit_bones[name])
        bpy.ops.object.mode_set(mode="OBJECT")


# --- animations ---

BONE = re.compile(r'^pose\.bones\["((?:[^"\\]|\\.)*)"\]')


def curves(a): return [c for l in getattr(a, "layers", []) for s in l.strips for bag in getattr(s, "channelbags", []) for c in bag.fcurves] or list(getattr(a, "fcurves", []))
def paths(a): return [c.data_path for c in curves(a)]


def moves_bones_of(a, rig):
    """Whether most of the bones it names are this skeleton's. An action with slots is judged slot by slot: each may be for another skeleton."""
    parts = {}
    for l in getattr(a, "layers", []):
        for s in l.strips:
            for bag in getattr(s, "channelbags", []): parts.setdefault(bag.slot_handle, []).extend(c.data_path for c in bag.fcurves)
    for all in parts.values() or [paths(a)]:
        names = {m.group(1) for m in map(BONE.match, all) if m}
        if names and sum(n in rig.data.bones for n in names) * 2 > len(names): return True
    return False


def strips(o): return [s for t in o.animation_data.nla_tracks if not t.mute for s in t.strips] if o.animation_data else []


def by_more_than_its_action(o):
    """Whether something else than the keys of its own action moves it too: how long that goes on, only the scene knows."""
    ad = o.animation_data
    if o.constraints or o.rigid_body or o.pose and any(b.constraints for b in o.pose.bones) or o.parent and o.parent_type not in {"OBJECT", "BONE", "ARMATURE"}: return True
    return bool(ad and (ad.drivers or strips(o) or ad.action and any(c.modifiers for c in curves(ad.action))))


def moves(o): return bool(o.animation_data and o.animation_data.action) or by_more_than_its_action(o)


def shows(o): return geometry(o) or o.type == "ARMATURE" or any(shows(c) for c in o.children)  # a camera, a lamp or a lone point moves nothing that comes in


def hangs_from(objects):
    """These objects and all that they hang from, by parent or by constraint, at whatever remove."""
    found, open_ = set(), list(objects)
    while open_:
        o = open_.pop()
        if o in found: continue
        found.add(o); open_ += [o.parent] if o.parent else []; open_ += rig_of(o)
        for c in list(o.constraints) + ([c for b in o.pose.bones for c in b.constraints] if o.pose else []):
            open_ += [t for t in [getattr(c, "target", None), getattr(c, "pole_target", None)] + [t.target for t in getattr(c, "targets", [])] if t]
    return found


def by_itself(o):
    """Whether it moves without being moved by another object."""
    d = getattr(o.data, "animation_data", None) if o.data else None
    return any(ad and (ad.action or ad.drivers) for ad in (o.animation_data, d)) or bool(strips(o) or o.rigid_body)


def beside_each_other(o):
    """Whether its strips lie over each other, each on a track of its own: that is how several animations are kept for a game, not one that plays in a row."""
    s = sorted(((s.frame_start, s.frame_end) for s in strips(o))); plain = all(x.blend_type == "REPLACE" and x.type == "CLIP" for x in strips(o))
    return plain and any(b[0] < a[1] - 1e-3 for a, b in zip(s, s[1:]))


def slot_of(o, a, taken=()):
    """The slot of an action that is meant for this object: the one it has or had, the one with its name, or the one whose curves move most of its bones. None: the action has no slots."""
    all = [s for s in getattr(a, "slots", []) if s.target_id_type in {"OBJECT", "UNSPECIFIED"}]
    if not all: return None
    ad = o.animation_data
    if ad and ad.action == a and ad.action_slot: return ad.action_slot
    had = next((s for s in all if ad and s.identifier == ad.last_slot_identifier), None) or next((s for s in all if s.identifier[2:] == o.name), None)
    if had: return had
    bones = o.data.bones if o.type == "ARMATURE" else {}
    def fits(s): return sum(bool(m) and m.group(1) in bones for l in a.layers for t in l.strips for bag in t.channelbags if bag.slot_handle == s.handle for m in (BONE.match(c.data_path) for c in bag.fcurves))
    return max(all, key=lambda s: (fits(s) > 0, s.handle not in taken, fits(s)))


def slots_of(rigs):
    """(skeleton, action) -> slot. The ones that are sure first; what is left goes to the others."""
    out = {}
    for a in {a for all in rigs.values() for a in all}:
        mine = [o for o, all in rigs.items() if a in all]; names = {o.name for o in mine}
        def sure(o): ad = o.animation_data; return not (ad and (ad.action == a or any(s.identifier == ad.last_slot_identifier for s in getattr(a, "slots", []))) or any(s.identifier[2:] == o.name for s in getattr(a, "slots", [])))
        taken = set()
        for o in sorted(mine, key=lambda o: (sure(o), o.name)):
            s = out[o, a] = slot_of(o, a, taken)
            if s: taken.add(s.handle)
    return out


def key_of(a, slot): return (a, slot.handle if slot else None)


def kept(objects, rigs):
    """The animations that are kept in the file for these objects: name -> [(object, action, slot)]."""
    out = {}
    for o in objects:
        for t in o.animation_data.nla_tracks if o.animation_data else []:
            for s in t.strips:
                if s.action and not any(x[0] == o and x[1] == s.action for all in out.values() for x in all):
                    own = len(t.strips) == 1 and not re.match(r"(\[Action Stash\]|NlaTrack)", t.name); out.setdefault(t.name if own else s.action.name, []).append((o, s.action, getattr(s, "action_slot", None)))
    slots = slots_of(rigs)
    for rig, all in rigs.items():
        for a in all:
            if not any(x[0] == rig and x[1] == a for y in out.values() for x in y): out.setdefault(a.name, []).append((rig, a, slots[rig, a]))
    return out


def follow(takes, followers):
    """Things held by a constraint (a sword in a hand) get keys of their own in every animation: the exporter takes only what has some."""
    scene = bpy.context.scene; seen = {}
    for o in {o for all in takes.values() for o, _, _ in all}:
        for t in o.animation_data_create().nla_tracks: t.mute = True
    for name, all in takes.items():
        for o, a, slot in all:
            ad = o.animation_data; ad.action = a
            if hasattr(ad, "action_slot"): ad.action_slot = slot or ad.action_slot or next(iter(ad.action_suitable_slots), None)
        a, b = int(min(x[1].frame_range[0] for x in all)), int(-(-max(x[1].frame_range[1] for x in all) // 1))
        for f in range(a, b + 1): scene.frame_set(f); seen.setdefault(name, []).append((f, [o.matrix_world.copy() for o in followers]))
        for o, _, _ in all: o.animation_data.action = None
    for o in followers:
        for c in list(o.constraints): o.constraints.remove(c)
        o.parent = None; o.rotation_mode = "QUATERNION"
    for name, frames in seen.items():
        for i, o in enumerate(followers):
            a = bpy.data.actions.new(f"{o.name}|{name}"); o.animation_data_create().action = a; before = None
            for f, all in frames:
                o.matrix_world = all[i]; q = o.rotation_quaternion
                if before and before.dot(q) < 0: o.rotation_quaternion = -q
                before = o.rotation_quaternion.copy()
                for p in ("location", "rotation_quaternion", "scale"): o.keyframe_insert(p, frame=f)
            takes[name].append((o, a, getattr(o.animation_data, "action_slot", None))); o.animation_data.action = None


def as_it_plays(objects):
    """The part of the scene in which something moves: (first, last) frame, or None."""
    scene = bpy.context.scene; a, b = scene.frame_start, scene.frame_end; before = None; first = last = None
    for f in range(a, b + 1):
        scene.frame_set(f); now = []
        for o in objects:
            now.extend(v for row in o.matrix_world for v in row)
            if o.pose: now.extend(v for p in o.pose.bones for row in p.matrix for v in row)
        if before is not None and any(abs(x - y) > 1e-6 for x, y in zip(now, before)):
            if first is None: first = f - 1
            last = f
        before = now
    return None if first is None else (first, last)


def whole(a): return (a.frame_range[0], a.frame_range[1])


LAYER = re.compile(r"^(base ?layer|layer ?\d*|anim(ation)? ?layer ?\d*)$", re.I)


def takes_of_fbx(objects):
    """What the importer made of the file's takes: name -> [(object, action, slot)]. The new one makes an action of a take, with a slot for each object; the old one an action for each object, called "object|take" or "object|take|layer"."""
    takes, names = {}, {o.name for o in objects}
    for a in bpy.data.actions:
        for o in objects:
            if report["importer"] == "new":
                ad = o.animation_data; slot = next((s for s in a.slots if s.identifier[2:] == o.name or ad and ad.action == a and ad.action_slot == s), None)
                if slot: takes.setdefault(a.name, []).append((o, a, slot))
            elif a.name.startswith(o.name + "|"): takes.setdefault(a.name[len(o.name) + 1:], []).append((o, a, None))
    out = {}
    for name, all in takes.items():
        bits = name.split("|")
        if len(bits) > 1 and LAYER.match(bits[-1]): bits.pop()
        if len(bits) > 1 and bits[0] in names: bits.pop(0)
        short = "|".join(bits); out[short if short not in out else name] = [apart(*x) for x in all] if len(all) > 1 else all
    return out


def apart(o, a, slot):
    """Objects that share one action (with a slot each) get their own copy: the exporter would take only one of them along."""
    if slot is None or not hasattr(a, "slots"): return o, a, slot
    ad = o.animation_data_create(); active = ad.action == a; b = a.copy(); mine = next(s for s in b.slots if s.identifier == slot.identifier)
    if active: ad.action = b; ad.action_slot = mine
    return o, b, mine


def as_tracks(takes):
    for o in {o for all in takes.values() for o, _, _ in all}:
        ad = o.animation_data_create(); ad.action = None
        for t in list(ad.nla_tracks): ad.nla_tracks.remove(t)
    for name, all in takes.items():
        for o, a, slot in all:
            t = o.animation_data.nla_tracks.new(); t.name = name; s = t.strips.new(name, int(round(a.frame_range[0])), a); s.name = name
            if hasattr(s, "action_slot"):
                slot = slot or s.action_slot or next(iter(s.action_suitable_slots), None)
                if slot and s.action_slot != slot:  # a strip made before its slot was known is one frame long
                    s.action_slot = slot; s.action_frame_start, s.action_frame_end = a.frame_range; s.frame_end = s.frame_start + (a.frame_range[1] - a.frame_range[0])


def animations(objects):
    """How the exporter has to go over them: every animation by itself, or the scene as it plays. None: nothing moves."""
    scene = bpy.context.scene
    if fbx:
        takes = takes_of_fbx(objects)
        if len(takes) > 1: as_tracks(takes); return "NLA_TRACKS"
        spans = [whole(a) for all in takes.values() for _, a, _ in all]
    else:
        objects = [o for o in objects if shows(o)]; rigs = {o: [a for a in bpy.data.actions if moves_bones_of(a, o)] for o in objects if o.type == "ARMATURE"}
        rigs = {o: all for o, all in rigs.items() if all}; movers = [o for o in objects if moves(o)]; free = {o for o in hangs_from(objects) if by_itself(o)}
        followers = [o for o in objects if o.constraints]; many = [o for o, all in rigs.items() if len(all) > 1]
        # several animations kept for one skeleton (and what it carries), or side by side on tracks: each comes in by itself. With more that moves they belong together: the scene as it plays.
        each = len(many) == 1 and free <= set(many) and (len(strips(many[0])) < 2 or beside_each_other(many[0])) or any(beside_each_other(o) for o in objects)
        spans = [] if each else [x for x in [as_it_plays(objects)] if x] if any(by_more_than_its_action(o) for o in movers) else [whole(o.animation_data.action) for o in movers]
        takes = {} if spans else kept(objects, rigs)  # also when nothing plays: animations that are only kept
        if takes and not any(o.type == "ARMATURE" for o in followers):
            done = {key_of(x[1], x[2] or slot_of(x[0], x[1])) for all in takes.values() for x in all}
            if any(o.animation_data and o.animation_data.action and key_of(o.animation_data.action, slot_of(o, o.animation_data.action)) not in done for o in objects): report["left"].append("actions")
            takes = {name: [apart(*x) for x in all] if len(all) > 1 else all for name, all in takes.items()}
            if followers: follow(takes, followers)
            as_tracks(takes); return "NLA_TRACKS"
        if takes: spans = [x for x in [as_it_plays(objects)] if x]
        used = {key_of(o.animation_data.action, slot_of(o, o.animation_data.action)) for o in objects if o.animation_data and o.animation_data.action} | {key_of(s.action, getattr(s, "action_slot", None) or slot_of(o, s.action)) for o in objects for s in strips(o) if s.action}
        if any(key_of(a, slot) not in used for (_, a), slot in slots_of(rigs).items()) or any(beside_each_other(o) for o in objects): report["left"].append("actions")
    if not spans: return None
    scene.frame_start = int(min(a for a, _ in spans)); scene.frame_end = max(scene.frame_start, int(-(-max(b for _, b in spans) // 1)))
    return "SCENE"


def surface_moves(objects):
    """Whether something else than bones and whole objects changes a shape while the scene plays (cloth, waves, hooks, keys on a modifier): a .glb of moving objects can't hold that."""
    import numpy as np
    scene = bpy.context.scene; at = scene.frame_current; off = []; look = []
    def set_(x, name, v):
        try: off.append((x, name, getattr(x, name))); setattr(x, name, v)
        except Exception: pass
    for o in objects:
        rest = [m for m in o.modifiers if m.type != "ARMATURE" and m.show_viewport]
        if any(m.type in {"CLOTH", "SOFT_BODY"} for m in rest): return True  # they only move when every frame is played
        if not rest and (o.type == "MESH" or not (o.data.animation_data or o.data.shape_keys if hasattr(o.data, "shape_keys") else o.data.animation_data)): continue
        for m in o.modifiers:
            if m.type == "ARMATURE" and m.show_viewport: set_(m, "show_viewport", False)
        for k in o.data.shape_keys.key_blocks[1:] if getattr(o.data, "shape_keys", None) else []: set_(k, "mute", True)  # said elsewhere
        look.append(o)
    a, b = scene.frame_start, scene.frame_end
    for x in {x for a_ in bpy.data.actions for x in whole(a_)} if look else (): a, b = min(a, int(x)), max(b, int(x))
    first, found = {}, False
    for f in sorted({int(a + (b - a) * k) for k in (0, .13, .37, .61, .83, 1)}) if look else ():
        scene.frame_set(f); deps = bpy.context.evaluated_depsgraph_get()
        for o in look:
            e = o.evaluated_get(deps)
            try: mesh = e.to_mesh()
            except RuntimeError: mesh = None
            p = np.empty(len(mesh.vertices) * 3 if mesh else 0, "f4")
            if mesh: mesh.vertices.foreach_get("co", p); e.to_mesh_clear()
            was = first.setdefault(o, p)
            if len(was) != len(p) or len(p) and np.abs(p - was).max() > 1e-4 * max(1e-3, np.ptp(was)): found = True
        if found: break
    for x, name, v in reversed(off): setattr(x, name, v)
    if look: scene.frame_set(at)
    return found


def mend_rate():
    """The exporter multiplies by the rate's base where it has to divide (Blender 4.2 to 5.2): 29.97 pictures a second would come out too short."""
    r = bpy.context.scene.render
    if abs(r.fps_base - 1) < 1e-6: return
    import io_scene_gltf2
    with open(os.path.join(os.path.dirname(io_scene_gltf2.__file__), "blender", "exp", "animation", "sampled", "object", "sampler.py"), encoding="utf8") as f: wrong = "render.fps * bpy.context.scene.render.fps_base" in f.read()
    if wrong: r.fps_base = 1 / r.fps_base


# --- the whole way ---

def convert():
    step("open"); folder = os.path.dirname(os.path.abspath(target)); lock_down(folder)
    if fbx:
        file = without_far(folder)
        bpy.ops.wm.read_factory_settings(use_empty=True)
        report["importer"] = "new"
        try:
            if bpy.app.version < (5, 2, 0) or not there(bpy.ops.wm.fbx_import): raise RuntimeError("no new importer, or one (before 5.2) that loses the animation of all but one object in a take")
            run(bpy.ops.wm.fbx_import, filepath=file, use_custom_props=False)
            if not bpy.context.scene.objects: raise RuntimeError("nothing came in")
        except RuntimeError as e:
            print("the other importer, because:", e); report["importer"] = "old"
            bpy.ops.wm.read_factory_settings(use_empty=True)
            if not there(bpy.ops.import_scene.fbx): raise
            run(bpy.ops.import_scene.fbx, filepath=file, use_custom_props=False)
    else:
        if os.path.dirname(os.path.abspath(source)) != folder and can_write_beside(source): return tell(False, "open drive")
        far = far_in_blend()
        if far is not None: report["host"] = far[:60]; return tell(False, "network")
        bpy.ops.wm.open_mainfile(filepath=source, load_ui=False, use_scripts=False)
    if bpy.context.view_layer.objects.active and bpy.context.view_layer.objects.active.mode != "OBJECT": bpy.ops.object.mode_set(mode="OBJECT")
    if lost_beside(folder): report["left"].append("beside")
    seen = bring_back_what_is_needed()
    if not seen: return tell(False, "nothing")
    for o in bpy.data.objects:  # smoke and liquid never reach a .glb, but would be worked out for every frame
        for m in [m for m in o.modifiers if m.type == "FLUID"]:
            if m.fluid_type == "DOMAIN" and "fluid" not in report["left"]: report["left"].append("fluid")
            if o.library is None: o.modifiers.remove(m)
            else: m.show_viewport = m.show_render = False  # in a file this one takes things from: it can't be taken out there
    drop_end_bones()
    if any(getattr(o.data, "shape_keys", None) and len(o.data.shape_keys.key_blocks) > 1 for o in seen): report["left"].append("shapes")
    if surface_moves(seen): report["left"].append("surface")
    mode = animations([o for o in bpy.context.view_layer.objects if o.visible_get()]); report["mode"] = mode; mend_rate()
    step("write")
    run(bpy.ops.export_scene.gltf, filepath=target, check_existing=False, export_format="GLB", export_yup=True, export_apply=True, use_visible=True, use_active_scene=True, export_morph=False, export_cameras=False, export_lights=False,
        export_extras=False, export_draco_mesh_compression_enable=False, export_leaf_bone=False, export_rest_position_armature=True, export_try_sparse_sk=False,
        **({"export_animations": False} if mode is None else {"export_animations": True, "export_animation_mode": mode, "export_force_sampling": True, "export_anim_scene_split_object": False, "export_anim_slide_to_zero": True}))
    tell(os.path.exists(target), "" if os.path.exists(target) else "nothing written")


try: convert()
except BaseException as e:
    import traceback
    traceback.print_exc(); tell(False, "unsafe" if isinstance(e, Refuse) else "failed: " + str(e)[:500]); sys.stdout.flush(); sys.stderr.flush(); os._exit(3)
sys.stdout.flush(); os._exit(0)  # at once: closing down in order would wait for the pipe above
