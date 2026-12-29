# Models made by Blender itself, for tools/tests/blender.cjs. Never opens a window or anyone's file:
#   blender.exe -b --factory-startup --python-exit-code 1 --python tools/tests/blender-models.py -- <folder>
# Writes <name>.glb, <name>/<name>.gltf (+ .bin and pictures) with Blender's own exporter, and <name>.json: where Blender itself says the
# points are, at rest and posed (glTF's axes: x, z, -y), with the poses as turns the app's rows take (own axes, X then Y then Z).
import bpy, sys, json, os, math
from mathutils import Matrix, Vector, Quaternion

out = os.path.abspath(sys.argv[sys.argv.index("--") + 1])
os.makedirs(out, exist_ok=True)
C = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))  # Blender's axes -> glTF's


def clean():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def rgb(name, c, metal=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]; b.inputs["Base Color"].default_value = (*c, 1); b.inputs["Metallic"].default_value = metal
    return m


def points():
    """Every point of every mesh as Blender shows it now (modifiers, bones, parents), in glTF's axes."""
    dg = bpy.context.evaluated_depsgraph_get(); dg.update(); r = {}
    for o in bpy.context.scene.objects:
        if o.type != "MESH" or o.hide_render: continue
        e = o.evaluated_get(dg); m = e.to_mesh()
        r[o.name] = [[round(v, 6) for v in (C @ e.matrix_world @ p.co.to_4d()).to_3d()] for p in m.vertices]
        e.to_mesh_clear()
    return r


def turn(m):
    """A matrix in Blender's axes of a node -> the app's x, y, z degrees: glTF's node axes are the same turn C on both sides."""
    q = m.to_quaternion().to_matrix()
    # the app: R = Rx * Ry * Rz
    y = math.asin(max(-1, min(1, q[0][2]))); x = math.atan2(-q[1][2], q[2][2]); z = math.atan2(-q[0][1], q[0][0])
    return [math.degrees(v) for v in (x, y, z)]


def export(name, posed, **o):
    kw = dict(export_yup=True, export_apply=True, export_animations=False, export_rest_position_armature=True, use_visible=False); kw.update(o)
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, name + ".glb"), export_format="GLB", **kw)
    os.makedirs(os.path.join(out, name), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, name, name + ".gltf"), export_format="GLTF_SEPARATE", **kw)
    rest = points(); poses = []
    for p in posed: poses.append({"rows": p(), "points": None}); bpy.context.view_layer.update(); poses[-1]["points"] = points()
    json.dump({"blender": bpy.app.version_string, "name": name, "rest": rest, "poses": poses}, open(os.path.join(out, name + ".json"), "w"))


def pose_bones(arm, turns):
    """Turn bones in their own axes (and shift some: only loose ones, Blender ignores a shift of a connected bone). An armature's bone keeps Blender's own axes in glTF (its Y runs along the bone), so the turn is the same there."""
    def go():
        rows = {}
        for b in arm.pose.bones: b.matrix_basis = Matrix()  # not on top of the pose before
        for n, e in turns.items():
            b = arm.pose.bones[n]; b.rotation_mode = "QUATERNION"
            R = Matrix.Rotation(math.radians(e[0]), 4, "X") @ Matrix.Rotation(math.radians(e[1]), 4, "Y") @ Matrix.Rotation(math.radians(e[2]), 4, "Z")
            b.rotation_quaternion = R.to_quaternion(); b.location = e[3:6] if len(e) > 3 else (0, 0, 0)
            rows[n] = {"rotation": list(e[:3]), "position": list(b.location)}
        return rows
    return go


# 1. a rigged mesh: a body with two arms and a head, weights by Blender's automatic weights
def rigged():
    clean()
    bpy.ops.object.armature_add(enter_editmode=True, location=(0, 0, 0)); arm = bpy.context.object; arm.name = "Rig"; eb = arm.data.edit_bones
    eb.remove(eb[0])
    def bone(n, a, b, parent=None, join=False, roll=0):
        e = eb.new(n); e.head = a; e.tail = b; e.roll = roll
        if parent: e.parent = eb[parent]; e.use_connect = join
    bone("Hips", (0, 0, 1), (0, 0, 1.6)); bone("Spine", (0, 0, 1.6), (0, .1, 2.4), "Hips", True, .3); bone("Head", (0, .1, 2.4), (0, .1, 3), "Spine", True)
    for s, k in (("L", 1), ("R", -1)):
        bone("Upper Arm." + s, (.3 * k, 0, 2.3), (1 * k, .1, 2.2), "Spine", False, .7 * k); bone("Hand." + s, (1 * k, .1, 2.2), (1.7 * k, .3, 2), "Upper Arm." + s, True, -.4)
        bone("Leg." + s, (.25 * k, 0, 1), (.3 * k, .05, 0), "Hips", False, .2)
    bpy.ops.object.mode_set(mode="OBJECT")
    import bmesh
    bm = bmesh.new()
    def rod(a, b, w):
        a, b = Vector(a), Vector(b); d = b - a; q = d.to_track_quat("Z", "Y").to_matrix().to_4x4(); n = 5
        r = bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation((a + b) / 2) @ q @ Matrix.Diagonal((w, w, d.length, 1)))
        es = [e for e in {e for v in r["verts"] for e in v.link_edges} if abs((e.verts[0].co - e.verts[1].co).normalized().dot(d.normalized())) > .99]
        bmesh.ops.subdivide_edges(bm, edges=es, cuts=n, use_grid_fill=True)
    rod((0, 0, .95), (0, .1, 2.4), .5); rod((0, .1, 2.4), (0, .1, 3), .45)
    for k in (1, -1): rod((.2 * k, 0, 2.3), (1.7 * k, .3, 2), .25); rod((.25 * k, 0, 1), (.3 * k, .05, 0), .28)
    me = bpy.data.meshes.new("Body"); bm.to_mesh(me); bm.free(); o = bpy.data.objects.new("Body", me); bpy.context.collection.objects.link(o); me.materials.append(rgb("Skin", (.9, .5, .2)))
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); arm.select_set(True); bpy.context.view_layer.objects.active = arm
    bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    assert any(len(v.groups) > 1 for v in me.vertices), "no shared weights"
    export("rigged", [pose_bones(arm, {"Spine": (20, 15, -10), "Upper Arm.L": (30, -20, 50), "Hand.L": (0, 40, 35), "Head": (-15, 40, 0)}),
                      pose_bones(arm, {"Hips": (10, 60, 5, .3, .2, -.4), "Leg.R": (-70, 0, 20), "Upper Arm.R": (0, 0, 80, 0, .2, 0), "Hand.R": (45, 0, 0)})])


# 2. parented objects without a skeleton: a crane
def parented():
    clean(); mats = [rgb("Red", (.8, .1, .1)), rgb("Steel", (.6, .6, .7), 1)]
    def add(name, size, at, rot, parent=None, m=0):
        bpy.ops.mesh.primitive_cube_add(size=1); o = bpy.context.object; o.name = name; o.data.transform(Matrix.Diagonal((*size, 1)))
        o.location = at; o.rotation_euler = [math.radians(v) for v in rot]; o.data.materials.append(mats[m])
        if parent: o.parent = parent
        return o
    base = add("Base", (2, 2, .5), (0, 0, .25), (0, 0, 20)); tower = add("Tower", (.5, .5, 3), (0, 0, 1.75), (0, 0, -35), base, 1)
    boom = add("Boom", (.4, 3, .4), (.1, 1.2, 1.4), (15, 0, 0), tower); boom.scale = (1.5, .8, 1.2)
    empty = bpy.data.objects.new("Pivot", None); bpy.context.collection.objects.link(empty); empty.parent = boom; empty.location = (0, 1.5, 0)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=.4); hook = bpy.context.object; hook.name = "Hook"; hook.parent = empty; hook.location = (0, 0, -.8); hook.data.materials.append(mats[1])
    # an object with a parent keeps the place it had when it was attached: Blender's own "parent inverse"
    lamp = add("Lamp", (.3, .3, .3), (2, 2, 2), (0, 30, 0)); bpy.context.view_layer.update(); lamp.parent = tower; lamp.matrix_parent_inverse = tower.matrix_world.inverted()
    export("parented", [])


# 3. a mesh with a picture on it
def textured():
    clean()
    im = bpy.data.images.new("Checks", 32, 32); im.pixels = [v for y in range(32) for x in range(32) for v in ((.9, .2, .1, 1) if (x // 8 + y // 8) % 2 else (x / 32, y / 32, 1, 1))]
    im.filepath_raw = os.path.join(out, "Checks.png"); im.file_format = "PNG"; im.save()
    bpy.ops.mesh.primitive_monkey_add(size=2, location=(0, 0, 1.5)); o = bpy.context.object; o.name = "Suzanne"; bpy.ops.object.shade_smooth()
    m = bpy.data.materials.new("Checked"); m.use_nodes = True; n = m.node_tree; t = n.nodes.new("ShaderNodeTexImage"); t.image = im; n.links.new(t.outputs["Color"], n.nodes["Principled BSDF"].inputs["Base Color"]); o.data.materials.append(m)
    export("textured", [])


# 4. modifiers and an unusual place: a mirrored, bevelled, subdivided thing with a stretched, turned and partly flipped place, and an armature with a scale of its own
def odd():
    clean()
    bpy.ops.object.armature_add(enter_editmode=True); arm = bpy.context.object; arm.name = "Bent Rig"; eb = arm.data.edit_bones; a = eb[0]; a.name = "Low"; a.head = (0, 0, 0); a.tail = (0, 0, 1)
    b = eb.new("High"); b.head = (0, 0, 1); b.tail = (0, .3, 2); b.parent = a; b.use_connect = True; bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=.3, depth=2, location=(0, 0, 1)); o = bpy.context.object; o.name = "Tube"; bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.mesh.subdivide(number_cuts=3); bpy.ops.object.mode_set(mode="OBJECT"); o.data.materials.append(rgb("Green", (.2, .7, .3)))
    bpy.ops.object.select_all(action="DESELECT"); o.select_set(True); arm.select_set(True); bpy.context.view_layer.objects.active = arm; bpy.ops.object.parent_set(type="ARMATURE_AUTO")
    arm.scale = (2, 2, 2); arm.rotation_euler = (math.radians(12), 0, math.radians(130)); arm.location = (1, -2, .5)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(-2, 1, 1)); c = bpy.context.object; c.name = "Mirrored"; c.data.materials.append(rgb("Blue", (.2, .3, .9))); c.data.transform(Matrix.Translation((.8, 0, 0)))
    c.modifiers.new("M", "MIRROR"); v = c.modifiers.new("B", "BEVEL"); v.width = .1; v.segments = 2; s = c.modifiers.new("S", "SUBSURF"); s.levels = 1; s.render_levels = 1; r = c.modifiers.new("A", "ARRAY"); r.count = 3; r.relative_offset_displace = (0, 1.2, 0)
    c.scale = (.5, 1.7, -1.3); c.rotation_euler = [math.radians(v) for v in (40, -65, 200)]
    export("odd", [pose_bones(arm, {"Low": (10, 0, 25), "High": (60, 30, 0)})])


for f in (rigged, parented, textured, odd): f()
print("MADE", bpy.app.version_string)
