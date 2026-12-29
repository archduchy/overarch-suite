# Hidden test host

`bash tools/harness/run.sh <app folder> <test script> [out name]` from the project folder, for example
`bash tools/harness/run.sh app-original tools/tests/features.cjs`. It starts the app out of sight (window at -32000, never
focused), with a throwaway profile and a throwaway animations folder (`test-runs/<out name>/animations`, holding copies of
two real animations). Dialogs are answered from a queue, the clipboard is a variable. One run ends after 90 s at most
(`R6T_LIMIT=60000` in ms to change). At most 4 runs at once; a fifth waits.

A test script is `module.exports = async (h) => { ... }`. It runs in Electron's main process. `h` has:

- `h.js(code)` run code in the page and get the value. The page has `window.__animator`: `store` (`doc`, `time`, `selection`,
  `apply(fn,label)`, `undo()`, `redo()`, `setTime(t)`, `setSelection({keys,layer,props})`), `tabs`, `screenOf("Right Arm")`,
  `gizmoHandle("X"|"Y"|"Z")` -> `{x,y,dx,dy}`, `timeline` (`timeX(t)`, `rulerY()`, `workAreaY()`, `keyXY(id,t)`, `diamondXY(layer,t)`,
  `markerXY(i)`, `rows()`), `graph` (`keyXY`, `handleXY`, `transitionXY("out"|"in")`, `mode`, `shown`), `commands`, `camera`, `presets`.
- `h.store(code)` same, with `s` = the store. `h.doc()`, `h.st()` (time, dirty, sel, undo, redo, tabs, path, title), `h.modal()` (open dialogs' text).
- Input (synthetic, never the real mouse or keyboard): `h.key("Ctrl+Shift+z")`, `h.key(" ")`, `h.key("ArrowRight",5,{repeat:true})`,
  `h.type("text")`, `h.click(x,y,{count,button,mods})`, `h.drag([x,y],[x,y],{steps,mods,during})`, `h.press(selector,text)`, `h.at(selector,text)`,
  `h.mouse(type,x,y,o)` (type "mouseWheel" takes `dx`,`dy`).
- `h.queue.open/save.push(path)` answers the next open/save dialog, `h.queue.box.push(0|1|2)` the next message box
  (unsaved work: 0 Save, 1 Don't Save, 2 Cancel). Since 0.3.0 the app asks these in its page; the harness presses that button there with a real
  click. No answer = cancelled. `h.queue.page = true`: the test answers them itself. `h.seen.*` lists the dialogs shown.
- `h.mcp(tool,args)` one call to the app's own MCP server -> `{status,isError,text,images}`; `h.mcp("tools/list")`. Never print the token.
- `h.check(name, ok, got)`, `h.note(x)`, `h.nap(ms)`, `h.until(code,ms)`, `h.shot(name)` (a PNG in the run folder), `h.win`, `h.fs`, `h.path`.
  Animations folder: `process.env.R6ANIM_DIR`.
- `module.exports.before = ({ OUT, dir, fs, path }) => { ... }` runs before the app starts: files in its settings folder (`OUT/profile`), words added to `process.argv`.
- `h.win.did` lists what the window was asked to do (`minimize`, `maximize`, `fullscreen true`, …): those are only played here, because the real ones
  would show the window on the owner's screen. `h.win.low = true` plays a minimised window; `h.win.raised` lists `restore` and `focus`.
  Windows' own boxes (a page that crashed or hangs) are in `h.seen.box` with `windows: true`; their answers come from `h.queue.box`.
  The real thing is tested by `tools/look/window.cjs` on the finished program.
- Every run that opens a window goes through the shared lock: `bash tools/look/locked.sh "<what>" bash tools/suite.sh app`.

Layer ids: Neck (Head), Root (Torso), RightShoulder, LeftShoulder, RightHip, LeftHip. Track ids: `RightShoulder.rotation.pitch|yaw|roll`,
`RightShoulder.slide.forward|up|out`, `Body.Lift|Forward|Side|Air`.
