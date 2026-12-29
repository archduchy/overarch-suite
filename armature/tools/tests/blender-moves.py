# Animated files made by Blender itself, for tools/tests/ways-in.cjs. Never opens a window or anyone's file:
#   blender.exe -b --factory-startup --python-exit-code 1 --python tools/tests/blender-moves.py -- <folder> [<the folder it is moved to afterwards>]
# Writes .blend, .fbx and .glb files, and <name>.json: where Blender itself says the points are, at rest and at some moments of each animation.
import bpy, sys, json, os, math
from mathutils import Matrix

given = sys.argv[sys.argv.index("--") + 1:]; out = os.path.abspath(given[0]); final = os.path.abspath(given[-1]); os.makedirs(out, exist_ok=True); FPS = 24
C = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))  # Blender's axes -> glTF's
at = lambda n: os.path.join(out, n)


def clean(): bpy.ops.wm.read_factory_settings(use_empty=True); bpy.context.scene.render.fps = FPS


def points():
    dg = bpy.context.evaluated_depsgraph_get(); dg.update(); r = {}
    for o in bpy.context.scene.objects:
        if o.type != "MESH" or o.hide_get(): continue
        e = o.evaluated_get(dg); m = e.to_mesh(); r[o.name] = [[round(v, 6) for v in (C @ e.matrix_world @ p.co.to_4d()).to_3d()] for p in m.vertices]; e.to_mesh_clear()
    return r


def at_frames(frames):
    r = []
    for f in frames: bpy.context.scene.frame_set(int(f), subframe=f % 1); r.append({"t": (f - 1) / FPS, "points": points()})
    return r


def say(name, **o): json.dump({"blender": bpy.app.version_string, **o}, open(at(name + ".json"), "w"))
def blend(name): bpy.ops.wm.save_as_mainfile(filepath=at(name + ".blend"), check_existing=False)
def fbx(name, **o): bpy.ops.export_scene.fbx(filepath=at(name + ".fbx"), **o)
def glb(name, **o): bpy.ops.export_scene.gltf(filepath=at(name + ".glb"), export_format="GLB", **o)


def color(o, c):
    m = bpy.data.materials.new(o.name); m.use_nodes = True; m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*c, 1); o.data.materials.append(m)


def rig(bones, tube):
    bpy.ops.object.armature_add(enter_editmode=True); arm = bpy.context.object; arm.name = "Rig"; eb = arm.data.edit_bones; eb.remove(eb[0])
    for n, a, b, p in bones:
        e = eb.new(n); e.head = a; e.tail = b; e.roll = .4 * len(n)
        if p: e.parent = eb[p]; e.use_connect = True
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=.3, depth=tube, location=(0, 0, tube / 2)); o = bpy.context.object; o.name = "Tube"; color(o, (.9, .5, .2))
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.mesh.subdivide(number_cuts=4); bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); arm.select_set(True); bpy.context.view_layer.objects.active = arm; bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    return arm


def action(arm, name, keys):
    """keys: bone -> [(frame, turn in degrees, shift or None)]"""
    ad = arm.animation_data_create(); a = bpy.data.actions.new(name); a.use_fake_user = True; ad.action = a
    for n, all in keys.items():
        b = arm.pose.bones[n]; b.rotation_mode = "XYZ"
        for f, turn, shift in all:
            b.rotation_euler = [math.radians(v) for v in turn]; b.keyframe_insert("rotation_euler", frame=f)
            if shift: b.location = shift; b.keyframe_insert("location", frame=f)
    return a


CHAIN = [("Hips", (0, 0, 0), (0, 0, 1), None), ("Spine", (0, 0, 1), (0, .2, 2), "Hips"), ("Head", (0, .2, 2), (0, .2, 3), "Spine")]


def still(arm):
    arm.data.pose_position = "REST"; bpy.context.scene.frame_set(1); r = points(); arm.data.pose_position = "POSE"; return r


# 1. a skeleton with two animations
def walker():
    clean(); arm = rig(CHAIN, 3)
    bend = action(arm, "Bend", {"Hips": [(1, (0, 0, 0), (0, 0, 0)), (12, (10, 40, 0), (.2, .5, -.3)), (30, (0, 200, 10), (0, 0, .4))], "Spine": [(1, (0, 0, 0), None), (15, (60, 0, 20), None), (30, (-30, 10, 0), None)], "Head": [(1, (0, 0, 0), None), (8, (0, 80, 0), None), (30, (0, -80, 30), None)]})
    twist = action(arm, "Twist", {"Hips": [(1, (0, 0, 0), (0, 0, 0)), (41, (0, 360, 0), (0, 1, 0))], "Spine": [(1, (0, 0, 0), None), (20, (0, 90, 45), None), (41, (0, 0, 0), None)]})
    rest = still(arm); moves = {}
    for a, frames in ((bend, (1, 9, 15, 22, 30)), (twist, (1, 11, 20, 33, 41))):
        for b in arm.pose.bones: b.rotation_euler = (0, 0, 0); b.location = (0, 0, 0)  # Twist says nothing about the head: it must not keep Bend's
        arm.animation_data.action = a; moves[a.name] = at_frames(frames)
    say("walker", rest=rest, moves=moves); arm.animation_data.action = bend; bpy.context.scene.frame_set(1)
    blend("walker"); fbx("walker"); glb("walker")


# 2. objects without a skeleton, stretched unevenly, one hanging from the other
def crane():
    clean()
    def add(n, size, where, parent=None):
        bpy.ops.mesh.primitive_cube_add(size=1); o = bpy.context.object; o.name = n; o.scale = size; o.location = where; o.parent = parent; color(o, (.7, .2, .2)); return o
    base = add("Base", (2, 3, .5), (0, 0, .25)); base.rotation_euler[2] = .5; tower = add("Tower", (.25, .2, 6), (0, 0, 3), base); boom = add("Boom", (1.5, 4, .15), (0, 1.5, .4), tower)
    for o, keys in ((base, ((1, (0, 0, 30), (0, 0, .25)), (20, (0, 0, 120), (1, 0, .25)), (45, (0, 0, 10), (1, 2, .5)))), (boom, ((1, (0, 0, 0), None), (20, (0, 0, 70), None), (45, (0, 0, -40), None)))):
        for f, turn, where in keys:
            o.rotation_euler = [math.radians(v) for v in turn]; o.keyframe_insert("rotation_euler", frame=f)
            if where: o.location = where; o.keyframe_insert("location", frame=f)
    bpy.context.scene.frame_end = 45; say("crane", moves={"": at_frames((1, 8, 20, 31, 45))}); bpy.context.scene.frame_set(1)
    blend("crane"); fbx("crane", bake_anim_use_all_actions=False, bake_anim_use_nla_strips=False); glb("crane", export_animation_mode="SCENE", export_anim_scene_split_object=False); fbx("crane-all")


# 2b. two objects that both take part in two takes
def takes():
    clean(); o = []
    for i, n in enumerate(("Left", "Right")): bpy.ops.mesh.primitive_cube_add(size=1, location=(3 * i, 0, 0)); o.append(bpy.context.object); o[i].name = n; o[i].scale = (1, 2, .5)
    moves = {}
    for name, k in (("Open", 1), ("Close", -1)):
        for i, x in enumerate(o):
            a = bpy.data.actions.new(name + x.name); a.use_fake_user = True; x.animation_data_create().action = a
            for f, v in ((1, 0), (10, 40 * k), (24, 90 * k + 20 * i)): x.rotation_euler[2] = math.radians(v); x.keyframe_insert("rotation_euler", frame=f)
        moves[name] = at_frames((1, 7, 15, 24))
        for x in o: t = x.animation_data.nla_tracks.new(); t.name = name; s = t.strips.new(name, 1, x.animation_data.action); s.name = name; t.mute = True; x.animation_data.action = None
    for x in o:
        for t in x.animation_data.nla_tracks: t.mute = False
    say("takes", moves=moves); glb("takes", export_animation_mode="NLA_TRACKS")


# 3. a hidden skeleton moved by a goal (IK), as many rigs are; and something hidden that must stay out
def goal():
    clean(); arm = rig(CHAIN, 3); e = bpy.data.objects.new("Goal", None); bpy.context.collection.objects.link(e); arm.pose.bones["Head"].bone.use_deform = True
    k = arm.pose.bones["Head"].constraints.new("IK"); k.target = e; k.chain_count = 3
    for f, p in ((1, (.5, .4, 2.6)), (25, (1.5, .3, 1.5)), (50, (-1, 1, 2))): e.location = p; e.keyframe_insert("location", frame=f)
    bpy.ops.mesh.primitive_monkey_add(); bpy.context.object.name = "Hidden Helper"; bpy.context.object.hide_set(True)
    bpy.context.scene.frame_end = 50; moves = at_frames((1, 13, 25, 40, 50)); say("goal", rest=still(arm), moves={"": moves}); arm.hide_set(True); e.hide_set(True); blend("goal")


# 4. face shapes and a picture inside the file
def extras():
    clean(); bpy.ops.mesh.primitive_monkey_add(size=2); o = bpy.context.object; o.name = "Face"
    im = bpy.data.images.new("Checks", 32, 32); im.pixels = [v for y in range(32) for x in range(32) for v in ((.9, .2, .1, 1) if (x // 8 + y // 8) % 2 else (.1, .3, .9, 1))]; im.filepath_raw = at("Checks.png"); im.file_format = "PNG"; im.save()
    m = bpy.data.materials.new("Checked"); m.use_nodes = True; n = m.node_tree; t = n.nodes.new("ShaderNodeTexImage"); t.image = im; n.links.new(t.outputs["Color"], n.nodes["Principled BSDF"].inputs["Base Color"]); o.data.materials.append(m)
    say("face", rest=points()); fbx("face", path_mode="COPY", embed_textures=True); o.shape_key_add(name="Basis"); k = o.shape_key_add(name="Smile"); k.data[0].co.x += 1; im.pack(); blend("face"); os.remove(at("Checks.png"))
    clean(); blend("empty"); bpy.context.collection.objects.link(bpy.data.objects.new("Only a point", None)); fbx("empty")


# 5. a file that carries programs: a text that runs when it is opened, a driver, and a handler's worth of trouble. Each would leave a file behind.
def programs():
    clean(); bpy.ops.mesh.primitive_cube_add(); mark = lambda n: os.path.join(final, n).replace("\\", "/")
    t = bpy.data.texts.new("start.py"); t.from_string(f"open('{mark('RAN-text.txt')}','w').write('ran')\n"); t.use_module = True
    d = bpy.context.object.driver_add("location", 0).driver; d.type = "SCRIPTED"; d.expression = f"len(str(open('{mark('RAN-driver.txt')}','w')))"
    blend("programs")
    for n in ("RAN-text.txt", "RAN-driver.txt"):
        if os.path.exists(at(n)): os.remove(at(n))


# 6. scenes that are more than the keys of their actions; what comes in is the scene as it plays
def cube(n, where=(0, 0, 0)): bpy.ops.mesh.primitive_cube_add(size=1, location=where); o = bpy.context.object; o.name = n; return o


def turning(o, frames, turn=90, name=None):
    a = bpy.data.actions.new(name or o.name); a.use_fake_user = True; o.animation_data_create().action = a
    for f, v in frames: o.rotation_euler[2] = math.radians(v); o.keyframe_insert("rotation_euler", frame=f)
    return a


def curves(a): return [c for l in getattr(a, "layers", []) for s in l.strips for bag in getattr(s, "channelbags", []) for c in bag.fcurves] or list(a.fcurves)


def scenes():
    # a car on a path for 100 frames beside an arm that turns for 10
    clean(); bpy.ops.curve.primitive_bezier_curve_add(radius=4); road = bpy.context.object; road.data.use_path = True; road.data.path_duration = 99; road.hide_set(True)
    car = cube("Car"); k = car.constraints.new("FOLLOW_PATH"); k.target = road; road.data.eval_time = 0; road.data.keyframe_insert("eval_time", frame=1); road.data.eval_time = 99; road.data.keyframe_insert("eval_time", frame=100)
    arm = cube("Arm", (0, 3, 0)); turning(arm, ((1, 0), (11, 80))); s = bpy.context.scene; s.frame_end = 100; say("road", length=99 / FPS, moves={"": at_frames((1, 11, 40, 77, 100))}); s.frame_set(1); blend("road")
    # a turn repeated by a Cycles modifier
    clean(); o = cube("Wheel"); a = turning(o, ((1, 0), (13, 60), (25, 0)))
    for c in curves(a): c.modifiers.new("CYCLES")
    s = bpy.context.scene; s.frame_end = 97; say("cycles", length=96 / FPS, moves={"": at_frames((1, 20, 44, 70, 97))}); s.frame_set(1); blend("cycles")
    # a skeleton with a second action, and something beside it that moves
    clean(); arm = rig(CHAIN, 3); action(arm, "Old", {"Spine": [(1, (0, 0, 0), None), (10, (40, 0, 0), None)]}); action(arm, "Walk", {"Spine": [(1, (0, 0, 0), None), (24, (0, 0, 70), None)]}); arm.pose.bones["Spine"].rotation_euler = (0, 0, 0)
    turning(cube("Prop", (3, 0, 0)), ((1, 0), (24, 90))); say("both", length=23 / FPS, moves={"": at_frames((1, 9, 17, 24))}); bpy.context.scene.frame_set(1); blend("both")
    # another base of the rate: 24 / 2 = 12 pictures a second
    clean(); turning(cube("Slow"), ((1, 0), (25, 90))); s = bpy.context.scene; s.render.fps_base = 2; r = at_frames((1, 9, 25))
    for m in r: m["t"] *= 2
    say("slow", length=2, moves={"": r}); s.frame_set(1); blend("slow"); fbx("slow")


# 7. simulations that keep their data on the disk: beside the file, or where the file says. "kept" is a cache made with other settings, which Blender would throw away.
def simulations():
    clean(); s = bpy.context.scene; s.frame_end = 12
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=6, y_subdivisions=6, size=2, location=(0, 0, 3)); o = bpy.context.object; o.name = "Cloth"; m = o.modifiers.new("Cloth", "CLOTH"); m.point_cache.frame_end = 12
    turning(cube("Turns"), ((1, 0), (12, 90))); blend("cloth"); m.point_cache.use_disk_cache = True; blend("cloth")  # only a saved file can have one on the disk
    for f in range(1, 13): s.frame_set(f)
    m.settings.mass += 1; s.frame_set(1); blend("cloth")
    for name, where in (("smoke", None), ("smoke-far", final + "-elsewhere")):
        clean(); s = bpy.context.scene; s.frame_end = 6; box = cube("Domain"); box.scale = (4, 4, 4); bpy.context.view_layer.update(); m = box.modifiers.new("Fluid", "FLUID"); m.fluid_type = "DOMAIN"; d = m.domain_settings; d.resolution_max = 8; d.cache_frame_end = 6; d.cache_type = "REPLAY"
        src = cube("Source"); m = src.modifiers.new("Fluid", "FLUID"); m.fluid_type = "FLOW"; m.flow_settings.flow_type = "SMOKE"; turning(src, ((1, 0), (6, 90))); d.cache_directory = where or "//cache_" + name; blend(name)


# 8. files that point to another computer (this one, through a pipe the test listens on)
def far():
    pipe = "\\\\localhost\\pipe\\armature-test\\"
    clean(); cube("Linked"); blend("library"); clean(); cube("Here")
    with bpy.data.libraries.load(at("library.blend"), link=True) as (a, b): b.objects = ["Linked"]
    for o in b.objects: bpy.context.collection.objects.link(o)
    bpy.data.libraries[0].filepath = pipe + "library.blend"; blend("far"); bpy.ops.wm.save_as_mainfile(filepath=at("far-packed.blend"), check_existing=False, compress=True)
    clean(); o = cube("Painted"); im = bpy.data.images.new("Far", 4, 4); im.source = "FILE"; im.filepath_raw = pipe + "far.png"; m = bpy.data.materials.new("Far"); m.use_nodes = True; n = m.node_tree; t = n.nodes.new("ShaderNodeTexImage"); t.image = im
    n.links.new(t.outputs["Color"], n.nodes["Principled BSDF"].inputs["Base Color"]); o.data.materials.append(m); fbx("far", path_mode="ABSOLUTE")


# 9. one skeleton with two animations, kept in the ways people keep them; each must come in by itself, with what the skeleton carries
def several():
    walk, run_ = {"Hips": [(1, (0, 0, 0), None), (24, (0, 0, 60), None)], "Spine": [(1, (0, 0, 0), None), (12, (30, 0, 0), None), (24, (0, 0, 0), None)]}, {"Hips": [(1, (0, 0, 0), None), (13, (50, 0, 0), None)], "Spine": [(1, (0, 0, 0), None), (13, (0, 40, 0), None)]}
    def still_(arm):
        arm.animation_data.action = None
        for b in arm.pose.bones: b.matrix_basis.identity()
        bpy.context.scene.frame_set(1); bpy.context.view_layer.update()
    def start(extra=None):
        clean(); arm = rig(CHAIN, 3); own = {}; more = extra(arm) if extra else None
        for n, k, end in (("Walk", walk, 24), ("Run", run_, 13)): own[n] = (action(arm, n, k), end)
        moves = {}
        for n, (a, end) in own.items(): still_(arm); arm.animation_data.action = a; moves[n] = at_frames((1, 6, end))
        still_(arm); bpy.context.scene.frame_end = 60; return arm, own, moves, more
    def track(arm, a, mute): t = arm.animation_data.nla_tracks.new(); t.name = a.name; s = t.strips.new(a.name, 1, a); s.name = a.name; t.mute = mute
    def camera(arm): d = bpy.data.cameras.new("Eye"); c = bpy.data.objects.new("Eye", d); bpy.context.collection.objects.link(c); k = c.constraints.new("TRACK_TO"); k.target = arm; c.location = (5, 0, 0); c.keyframe_insert("location", frame=1); c.location = (0, 5, 0); c.keyframe_insert("location", frame=50)
    def sword(arm): o = cube("Sword", (0, 0, 4)); o.scale = (.1, .1, 2); k = o.constraints.new("CHILD_OF"); k.target = arm; k.subtarget = "Head"; bpy.context.view_layer.update(); k.inverse_matrix = (arm.matrix_world @ arm.pose.bones["Head"].matrix).inverted(); return o
    for name, extra, how in (("idle", None, None), ("stashed", None, True), ("pushed", None, False), ("camera", camera, None), ("sword", sword, None)):
        arm, own, moves, _ = start(extra)
        if how is not None:
            for a, _ in own.values(): track(arm, a, how)
        elif name in ("camera", "sword"): arm.animation_data.action = own["Walk"][0]
        bpy.context.scene.frame_set(1); say(name, moves=moves); blend(name)
    # a second skeleton with the same bones, neither playing anything
    arm, own, moves, _ = start(); d = arm.copy(); d.name = "Other"; d.data = arm.data.copy(); d.animation_data_clear(); d.location.x = 4; bpy.context.collection.objects.link(d); say("two", moves=moves); blend("two")


# 10. pictures that hold by chance what looks like a path to another computer
def chance():
    import struct, zlib
    clean(); o = cube("Pictured"); im = bpy.data.images.new("Dots", 16, 16); im.pixels = [v for y in range(16) for x in range(16) for v in ((1, .5, 0, 1) if (x + y) % 2 else (0, .2, .8, 1))]; im.filepath_raw = at("Dots.png"); im.file_format = "PNG"; im.save()
    data = open(at("Dots.png"), "rb").read(); body = b"prVt" + b"\x01\"\\\\qz\\k\x02\x00\\\\a\\b\x00\x01\x00\\\\\xe9\x81/xyzuvwabc\x00"; data = data[:33] + struct.pack(">I", len(body) - 4) + body + struct.pack(">I", zlib.crc32(body)) + data[33:]; open(at("Dots.png"), "wb").write(data)
    bpy.data.images.remove(im); im = bpy.data.images.load(at("Dots.png")); im.pack(); m = bpy.data.materials.new("Dots"); m.use_nodes = True; n = m.node_tree; t = n.nodes.new("ShaderNodeTexImage"); t.image = im; n.links.new(t.outputs["Color"], n.nodes["Principled BSDF"].inputs["Base Color"]); o.data.materials.append(m)
    blend("chance"); fbx("chance", path_mode="COPY", embed_textures=True); os.remove(at("Dots.png"))


# 11. (0.6.2) movement of a surface itself, smoke taken from another file, two skeletons that share one action with a slot for each
def surfaces():
    def grid(n): bpy.ops.mesh.primitive_grid_add(x_subdivisions=8, y_subdivisions=8, size=2); o = bpy.context.object; o.name = n; return o
    def begin(): clean(); bpy.context.scene.frame_end = 20
    begin(); grid("Water").modifiers.new("Wave", "WAVE"); blend("wave")
    begin(); o = grid("Pulled"); e = bpy.data.objects.new("Hook", None); bpy.context.collection.objects.link(e); m = o.modifiers.new("Hook", "HOOK"); m.object = e; m.vertex_indices_set([0, 1, 2]); e.keyframe_insert("location", frame=1); e.location.z = 3; e.keyframe_insert("location", frame=20); blend("hook")
    begin(); o = cube("Swells"); turning(o, ((1, 0), (20, 90))); m = o.modifiers.new("Push", "DISPLACE"); m.strength = 0; m.keyframe_insert("strength", frame=1); m.strength = 2; m.keyframe_insert("strength", frame=20); blend("swells")
    begin(); o = cube("Smooth"); o.modifiers.new("Round", "SUBSURF"); o.modifiers.new("Edge", "BEVEL"); turning(o, ((1, 0), (20, 90))); blend("smooth")
    clean()
    with bpy.data.libraries.load(at("smoke-far.blend"), link=True) as (a, b): b.objects = a.objects
    for o in b.objects: bpy.context.scene.collection.objects.link(o)
    turning(cube("Turns"), ((1, 0), (6, 90))); bpy.context.scene.frame_end = 6; blend("smoke-linked")
    if bpy.app.version < (4, 4, 0): return
    def one(n, x):
        d = bpy.data.armatures.new(n); r = bpy.data.objects.new(n, d); bpy.context.collection.objects.link(r); bpy.context.view_layer.objects.active = r; bpy.ops.object.mode_set(mode="EDIT")
        b = d.edit_bones.new("Arm" + n); b.head = (0, 0, 0); b.tail = (0, 0, 1); bpy.ops.object.mode_set(mode="OBJECT"); r.location.x = x; o = cube(n + "Mesh", (x, 0, .5)); o.vertex_groups.new(name="Arm" + n).add(range(8), 1, "REPLACE"); o.modifiers.new("Rig", "ARMATURE").object = r; return r
    def keys(r, act, slot, y):
        ad = r.animation_data_create(); ad.action = act; ad.action_slot = slot; b = r.pose.bones[0]
        for f, v in ((1, 0), (10, y)): b.location = (0, v, 0); b.keyframe_insert("location", frame=f)
        ad.action = None; b.location = (0, 0, 0)
    for name, playing in (("slots", False), ("slots-one", True)):
        clean(); l, r = one("Left", 0), one("Right", 5); act = bpy.data.actions.new("Both"); act.use_fake_user = True; s = act.slots.new("OBJECT", "First"); keys(l, act, s, 1); keys(r, act, act.slots.new("OBJECT", "Second"), -4)
        if playing: l.animation_data.action = act; l.animation_data.action_slot = s
        blend(name)


for f in (walker, crane, takes, goal, extras, programs, scenes, simulations, far, several, chance, surfaces): f()
print("MADE", bpy.app.version_string)
say("made")
