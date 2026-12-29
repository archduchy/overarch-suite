# Export to Roblox (0.8.0): what Roblox does, and how the file is made

Read this before touching `app/out/shared/roblox.mjs`, `app/out/renderer/studio/to-roblox.js` or `tools/roblox/`.

## What was tried in Roblox Studio (2026-12-28, its own R6 character, clips only registered for the session)

- A joint: `Part1 = Part0 * C0 * Transform * C1^-1`; a Pose's CFrame is that Transform. The C0 and C1 of Studio's R6 character are the ones in `JOINTS`.
- **Turns between two poses go one of two ways, and neither is an even turn.** When the first keyframe is at 0, all of them are evenly spaced and every pose is Linear, the two quaternions are
  mixed straight and made one long again (over 90° up to 0.92° off an even turn, over 170° up to 7°). In every other clip, so in almost all of ours, Roblox goes straight between rotation vectors
  (axis times angle, no more than 180°; when that is the long way, one of the two is taken the other way round). Between two poses 27° apart that was 0.47° off, 90° apart 5.6°. One pose of another style on any joint
  is enough for the second way. So keys go in between, close enough for both (`ways` in `roblox.mjs`).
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
