# Export to Roblox (0.8.0): what Roblox does, and how the file is made

Read this before touching `app/out/shared/roblox*.mjs`, `app/out/renderer/studio/to-roblox.js`, `import-roblox.js`, `app/out/main/roblox-import.cjs` or `tools/roblox/`. The way back in: "Curves" and "Import" at the end.

## What was tried in Roblox Studio (2026-12-28, its own R6 character, clips only registered for the session)

- A joint: `Part1 = Part0 * C0 * Transform * C1^-1`; a Pose's CFrame is that Transform. The C0 and C1 of Studio's R6 character are the ones in `JOINTS`.
- **Turns between two poses go one of two ways, and neither is an even turn.** When Roblox takes the keyframes for evenly spaced (no gap more than 10 % off the first one, every pose Linear, the same parts in each; HumanoidRootPart and poses of weight 0 don't count), it ignores their times and plays them evenly from 0 to the last one's time, and the two quaternions are
  mixed straight and made one long again (over 90° up to 0.92° off an even turn, over 170° up to 7°). In every other clip, so in almost all of ours, Roblox goes straight between rotation vectors
  (axis times angle; each turn can be written in two ways, and of the three lines between them it takes the shortest: 224 random pairs, none off, 2026-12-31). Between two poses 27° apart that was 0.47° off, 90° apart 5.6°. One pose of another style on any joint
  is enough for the second way. So keys go in between, close enough for both (`ways` in `roblox.mjs`).
- **A CurveAnimation is played in thirtieths of a second**: Studio works out its curves 30 times a second and goes straight between (so a jump by Constant takes up to 1/30 s there). Armature keeps the curve its maker drew; at every thirtieth the two are the same.
- **A pose counts only inside the pose of the part its joint hangs on** (Torso in HumanoidRootPart, the others in Torso); of two in the same one the last counts. One that lies elsewhere moves nothing.
- **Holding by an easing style:** Constant (1) holds only with `EasingDirection` Out (1); with In (0, the default) the next pose shows at once, with InOut it changes in the middle. We don't use it: every
  pose is Linear, and a held key is two keys, one 0.0001 s before the jump and one at it. Both count (tried up to 251 s; 0.00001 s is too fine from 60 s on).
- A pose with weight 0 leaves its part to animations of lower priority. So HumanoidRootPart always has 0, and Torso when the body itself isn't animated.
- Loop: the last keyframe's time is the length; there the animation starts over. Markers fire at every round (`GetMarkerReachedSignal(name)`, with the marker's `Value`), odd letters survive.
- Priorities: Idle 0, Movement 1, Action 2, Action2 3, Action3 4, Action4 5 (Core 1000 is Roblox's own and not offered).
- Studio's own reader takes the text of the file as it is (`SerializationService:DeserializeInstancesAsync`, and as a part of a place).
- Outside a running game, a joint that an animation doesn't move keeps what the last one left: a test needs a new character each time.

Read in Studio's own files, not tried: its Animation Editor cuts what is longer than 30 s when it loads it; uploading is in the Explorer's right-click menu, Save / Export > Save to Roblox….

## How the keys come about

`bake()` looks at the six joints on a fine grid (at least 240 times a second and 4 times a frame, at most 400,000 moments) and at every key and marker. Between two keys of a joint it adds one
where the straight way is furthest off, until every joint is within 0.002 studs and 0.1°. New ones go on whole frames where possible. Every keyframe holds all written joints. In the end it plays
the result the way Roblox does and measures all six parts in the world: that is what the window says. A leg hangs from the torso, so its error can be a bit larger than a joint's.
In Studio (2026-12-28, 18 files exported by the window, about 400 moments each): at most 0.0045 studs and 0.153° off; the places are as the window says to 0.0001 studs, the turns up to 0.02° more
(0.07° where it says 0.00°: Studio's own rounding, it calculates with fewer digits). Not measured: the last 0.0001 s before a jump. More than 20,000 keyframes are refused.

## The proof, again

1. `bash tools/look/locked.sh "roblox" bash tools/suite.sh app roblox` exports a set through the window and leaves `.rbxmx` and `.json` in `test-runs/s-app-roblox/exports`.
2. `node tools/roblox/place.mjs test-runs/s-app-roblox/exports test-runs/roblox/armature-proof.rbxlx`
3. `powershell -File tools/roblox/studio.ps1 -Start` (a Studio of its own, minimised; refuses under 4 GB of free memory). `-Stop` ends that one and no other.
4. Through the Roblox Studio MCP, with that Studio's id: `return require(game.ServerStorage.Check:Clone())()` in the Edit view.

## Curves (CurveAnimation)

Measured in a Studio of our own (2026-12-31). Code: `shared/roblox-curves.mjs`; the test file `tools/tests/roblox-files/curves.rbxm` and the script for it: `tools/roblox/curves.luau`.

- Each part is a folder with its name (folders can lie in each other, as the parts hang). In it: `Position` (a Vector3Curve with FloatCurves X, Y, Z) and `Rotation`: an EulerRotationCurve (three angles; its order is XYZ 0, XZY 1, YZX 2, YXZ 3, ZXY 4, ZYX 5) or a RotationCurve (whole turns).
- A key's mode counts for the way to the next key: Constant 0, Linear 1, Cubic 2. Cubic is a Hermite curve with slopes per second; a slope that isn't set is 0.
- A RotationCurve turns evenly from key to key (slerp), the short way. Its mode shapes how fast.
- An axis without keys is 0. The animation is as long as its last key; a MarkerCurve doesn't make it longer.
- **Roblox plays it sampled 30 times a second**, straight lines between. Armature reads and keeps the curve its maker drew.
- A MarkerCurve is one event name; each of its markers has a time and a value.
- In a file the keys are one property, `ValuesAndTimes` (little-endian; in .rbxmx the same bytes as base64). Times are i32, 2400 to the second.
  - FloatCurve: u32 2, u32 count, 14 bytes a key (u8 mode; u8 flags, bit 0 left slope set, bit 1 right; f32 value, left, right); then u32 1, u32 count, the times.
  - RotationCurve: u32 1, u32 count, 25 bytes a key (u8: low 2 bits the mode, bits 2 and 3 left and right set; f32 quaternion x y z w, left, right); then the times in the same way.
  - MarkerCurve: u32 2, u32 count, texts that end with a zero; then the times.
- Through Studio's MCP `RotationCurve:SetKeys` fails; `InsertKey` works.

## Import (1.6.0)

File > Import from Roblox… (also a button in the Files panel, and dropping a file on the window) and Claude's `import_roblox` and `read_from_studio`. Reading: `shared/roblox-read.mjs` (checks), `roblox-binary.mjs` (.rbxm), `roblox-doc.mjs` (makes Armature's animation), `roblox-luau.mjs` (the texts for Studio), `main/roblox-import.cjs`, `main/roblox-reader.cjs`. Nothing is uploaded, and nothing in a place changes.

**How Roblox reads keyframes** (measured, and followed by `checked` in `roblox-read.mjs`):

- A pose counts only inside the pose of the part its joint hangs on (Torso in HumanoidRootPart, the others in Torso); of two in one parent the last counts. A parent's weight 0 doesn't matter; a pose's own weight 0 counts for nothing, any other (tried: .01, .25, .5, 2) plays as 1.
- Evenly played: every gap within 10 % of the FIRST gap, every counting pose Linear (the last keyframe too), the same parts in each. Then the times are ignored (keyframe i of n plays at i x length / (n - 1), counted from 0) and turns are mixed quaternion to quaternion.
- Otherwise the times count (the first pose holds from 0 until its time) and a turn goes along the shortest of the three axis-times-angle lines. HumanoidRootPart's pose counts for neither rule and is not read.
- A CurveAnimation with more than one folder for a part: one is played, whole. The one with most of the parts it hangs on right above it (Right Arm in Torso in HumanoidRootPart) wins, of equals the first; one folder more may lie above, deeper ones and ones without curves don't count. Of two curves called Position in one folder the last counts. (`fits` in `roblox-read.mjs`.)
- Easing styles and directions: `eased`, measured with `tools/roblox/eases.luau`.

**Sources.**

- A file (.rbxm or .rbxmx, KeyframeSequence or CurveAnimation, also several, also deep in a model).
- An open Studio place: Workspace, ReplicatedStorage, ServerStorage, ServerScriptService, ReplicatedFirst, StarterPlayer, StarterPack, StarterGui and Lighting are looked through. Animation objects that only hold an id are listed with it. A place being played is not read.
- An id or roblox.com link: the signed-in Studio loads it (`GetAnimationClipAsync`). Tried: Roblox's own, one's own unpublished, a group's and other people's public ones load; other people's private ones did not (0 of 3). Armature never sees a sign-in.
- Studio's MCP hands on at most 100,000 letters, so an answer comes as JSON, packed with zstd, in pieces of 90,000. Every piece reads all of it again; a hash says whether it changed meanwhile.

**What comes of it** (`roblox-doc.mjs`): a new animation, the window's as an unsaved tab. Every key its maker set stays a key at its time; held, straight or curved as it was; keys are added where Armature's way would leave Roblox's by more than 0.5° or 0.01 studs. A part with a key at nearly every frame (at least 9; on average under 0.1 s apart when all are straight, else under 0.042 s) has its keys set anew. The frame rate is the first of 60, 24, 25, 48, 50, 100, 120 that all key times lie on, else 60. Events become markers (one per frame), Loop stays. Priority is not kept; a note says it when it isn't Action.

**Said in the notes, not passed off as something else:** a turn that also stretches or skews (the nearest real turn is taken; one that makes larger, smaller or mirrors is refused), an easing style or direction Armature doesn't know (Linear), events after the end (left out, Roblox never gets there).

**A process of its own reads** (`main/roblox-reader.cjs`, started and ended by `reads` in `main/roblox-import.cjs`): a file or Studio's answer goes in, a list comes back, then one finished animation at a time. The sums it needs about a body are cut out of `index.js` by the `// src/core/….ts` lines, so those lines must stay. It may take 1 GB of memory and 60 s for an answer, ends by itself after 20 s without a question and starts again when asked. In Electron the memory limit only works as `--js-flags=--max-old-space-size=…`. Stop, closing the window and another file end it.

**Limits.** Only R6, at most 60 s. A file at most 40 MB (200 MB unpacked), 500,000 things, 60 deep, 200 animations, 500,000 keys in all of them together; one animation at most 20,000 keyframes (of a CurveAnimation 120,000 keys) and 2,000 events. What is made of it has at most 140,000 keys, as a file of Armature's can have 50 MB. From a place at most 200 animations and 200 ids are listed, and one answer at most 8 MB packed (64 MB unpacked). The window brings in at most 20 at a time. Everything read is data from outside: counted and checked, refused with one sentence; an .rbxmx with a document type or entities of its own is refused.

**Proof in Studio:** `node tools/roblox/import.mjs` (place made by `tools/roblox/import-place.luau`; see the heads of both).

