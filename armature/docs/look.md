# The look (0.3.0 on)

Armature has the look of the owner's other apps. New screens follow it too. Source, in this order: Keystone's own code (`D:\claude\web novel stuff\tools\novelkit`),
`D:\claude\claude app\docs\keystone-reference.md` (the K numbers below), `D:\claude\claude app\work\look-audit\RULES.md`.

## Where it lives

| File | What |
|---|---|
| `app/out/renderer/kit/` | `suite.css`, `suite.js`, `icons.js`: byte for byte from `D:\claude\claude app\kit\`. Never edit them; `tools/check.py` compares their hashes. A newer kit: copy all three, put the new hashes in `check.py`, run the suite. |
| `app/out/renderer/look/app.css` | Our own rules and **every colour the canvases use**, dark and light, as variables (`--tl-*` timeline, `--gr-*` graphs, `--cv-*` curves, `--pv-*` presets, `--v3-*` 3D view, `--box-*` the pulled box). |
| `app/out/renderer/look/head.js`, `look.js` | The theme before the first paint; menus, dialogs, notices and keys of the app joined to the kit. |
| `app/out/renderer/look/icons.css` | The small icons, made by `tools/look/make-icons.mjs` from the Lucide set of the kit (ISC licence, some from Feather: MIT). |
| `app/out/main/look.js` | The window without Windows' title bar: size and place, theme, reduced motion, kept in `look.json` in the settings folder; questions of the main program asked in the page. |

Rules for new work: no colour written in a script (add a variable for both themes, read it with `Look.colours`); a list is a `<select>` (the kit draws it) or
`Suite.menu`; a dialog is `.modal > .dialog` with `h2` and `.buttons` (look.js dresses it: Cancel, then the blue one at the right); icons only from the kit, never a
typed sign; glass only for bars, menus and dialogs, flat inside the timeline, graph and 3D view.

## Which K point applies where

| Points | Armature |
|---|---|
| K1, K2, K41 | Page, cards, text, and all canvases, both themes; the class stands on the root before the body exists. |
| K3, K4 | Starts dark, never asks Windows, kept in `look.json`; switched in Settings only. |
| K5, K6, K7 | Type of the kit; panels 12 px as Emboss' dense ones, their headings 13 px; the timeline's clock is the thin number. Page title only in Settings. |
| K8 to K15 | Title bar (42) and the menu row under it (34) are one glass block; logo in the middle; round buttons; no version number. |
| K16, K17 | The menus (File, Edit, …) stand where the other apps have their tabs; the gear is at their right. The open files are a pill at the left end of the title bar; its light patch glides from file to file. |
| K21 to K24, K37 | Buttons, fields, lists. 31 high in dialogs and Settings, 24 in the panels, timeline and over the 3D view. |
| K25 | In Settings. |
| K26 | In Settings, and everywhere one of several is chosen: Rotate / Move, the camera's tool, the kind of graph (`Look.choose`; grey or white pill, never blue). What is on or off by itself is a switch in the Sound tab (see **Switches** below); elsewhere it is still a blue tint (`.btn.on`). |
| K27, K28 | Every list, the menus, the right-click menu of a key. |
| K29 | The 3D view, the right column, the timeline: three cards, 6 apart. |
| K32, K33, K39 | Every dialog (a press beside it closes it, and asks first when something was typed or chosen), also the questions about unsaved work and Claude's requests, which were Windows' boxes before. |
| K34 | Notices, but over the top right of the 3D view (see below). |
| K35, K36, K38, K40 | Everywhere. |
| K42 | Shadow, corners, border colour, 800 x 500 at the least. |
| K45 | Everywhere; takes show "2026-12-22 5:31 PM". |

## What differs, and why

- **K14**: F11 stays "Custom View 1", as before: no shortcut may change. Full screen is the round button; Esc leaves it. Whoever frees F11 in Keyboard Shortcuts gets it for full screen.
- **K8**: the second row is 34 high, not 50.85, and rows, gaps and small buttons are tighter than in the other apps: at the same window size the 3D view, the right
  column and the timeline must show as much as 0.2.1 did. `tools/look/room.cjs` measures it, `look-fixes-2.cjs` keeps it.
- **Panel headings** are 13 px, smaller than the suite's card titles (15), for the same reason.
- **Selected keys** have an edge of their own (`--tl-key-sel-line`: white in dark, dark blue in light), so that they show on the blue of a highlighted row. A row's key of which only some are selected has that edge and a blue middle line; its halves keep their own colours, because a half now says how the movement comes in or goes out.
- **Lists in the rows of a model** are 18 high, others 24: the timeline's rows are 22, because its canvas draws them so.
- **K19, K20, K30, K31**: only in Settings; the work area fills the window and has no tables or badges. Rows of the timeline are 22 high because its canvas draws them so.
- **K18**: no second row under the menus.
- **K33**: only a press beside a dialog asks before typed text is lost; Escape, Cancel and Close go at once, as they always did here.
- **K34**: a notice at the window's top right would lie on the right column's buttons for 9 seconds; the 3D view is free there. With a dialog open it stands beside, under or
  above the dialog, in Settings at the bottom right.
- **Glass**: the bar on top has no blur behind it (nothing ever moves under it) and the rows' icons are pictures in two colours, not masks: both cost the graphics process
  a pass per frame while scrubbing. `frame-work.cjs` keeps it so: no mask in a row, no blur on the work screen.
- **K43**: no 440 ms morph for maximise and full screen. The other apps move a picture that Windows itself composes in a second window (DWM), which needs native code;
  Electron has none of it. The two ways it does have, measured (`tools/look/morph.cjs`, 1200 x 800 to 1920 x 1040): sizing the window step by step gives 10 to 11 sizes in
  440 ms (a smooth movement needs 26), and in a third of the frames the page is not at the window's size, up to 200 px short, so an empty edge would show (measured in a hidden window, not watched); a second window with
  a picture of the page needs about 275 ms before anything can move. Maximise keeps Windows' own short movement (the window still has Windows' caption style), full screen
  is one step. The green button has no snap menu: Keystone's has none either. Edges, Win + arrows and double click work.
- **Bone lines (0.4.0)**: the bones of the selected model are drawn over it in `--v3-bone`, the selected bone in `--v3-bone-on`: a green and a warm one, so they show on both grounds and
  aren't taken for the blue of a selection. Each has a faint body, the selected one a solid body twice as wide with an edge in the colour of the ground (`--v3-bg`): with lines alone it was
  lost on a model of a like colour. Never in a picture or a saved frame. A light's rays and the rim round its lamp use `--v3-null`: a pale lamp was lost on the light ground.
- **Colour field (0.4.0)**: the kit has none, so `input.colour` in `app.css` draws it at the size of the panel's number fields (52 x 20); what opens is the runtime's own colour picker.
- **Importing (0.5.1)**: the window while Blender works is the export's own (bar, one line, Stop; Escape asks first). Choosing an animation is a dialog with the suite's list. No new colours or icons.
- **Export (0.5.0)**: the picture on top of the dialog is drawn by the export itself, on the ground picked; see-through shows as the usual small squares (`--fill`), whose edge is `--rim`. While
  it runs, a second dialog has the kit's `.meter` and one button, Stop. The 3D view behind rests meanwhile.
- **Export to Roblox (0.8.0)** is one more Format of that dialog. The steps for Studio are a `.hint.export-steps` block under a line in `--line`, one paragraph a step, the first line in `--text`. A row that means nothing for the format isn't shown; in a scene only Format is. Since 1.8.0 it is the first Format of an animation, and **Loop** is a tick there as in the Composition Settings; Cancel leaves the animation alone.
- **Export… in the File section (1.8.0)**: a row of its own at the end, the section's one `.btn.primary`. Since 1.9.0 every `.btn.primary` is a little darker than `--blue` in the dark theme (`look/app.css`), so its white words have 4.5 to 1.
- **Windows (1.9.0)**: one blue button at most. A message keeps its title and buttons, only its text scrolls (Page Down, End and the arrows move it from a button too). Lists and texts that scroll fade their last line in sight; a strip of 18 px at the end keeps the last one clear. Buttons and menus are in title case.
- **Panel tabs (1.9.0)**: folder tabs in a strip of 24 (`look/dock.css`), not a pill like the open files. The chosen one is 21 high and has the colour its panel begins with (`--top`), so no line parts the two; the others are 19, in `--dock-behind`. The blue line on top of a tab marks the panel in use. Bolder by a stroke, never by weight: the neighbours may not move.
- **Zoom of the time (1.9.0)**: at the left end of the strip under the rows, 12 px from the names, glass 14, gap 6, slider 90 to 190 (a low window: glass 11, slider 72): `--zoom-left`, `--zoom-glass`, `--zoom-gap`, `--zoom-wide` in `app.css`. In the strip it lies over the playhead's line; rows and ruler keep the line.
- **Files at the top** (1.9.1): more tabs than fit fade over 28 px at the side where the strip goes on (`.more-left`, `.more-right`), as the panel tabs do; the chosen file stands whole and clear of the fade.
- **2D tools in two rows** (1.9.1): where zoom, tools, size and colour don't fit in one row, zoom, size and colour stand above and the tools below, with every tool in hand. At Fit the page begins 12 px below the bar, in one row or two.
- **Menu icons (1.9.0)**: 14 px before each name, from the kit (`MENU_ICONS` in the bundle); under 980 px of width they go first. The kit has no `layers` and no `sparkles`, so Layer has `list` and Effect `options`.
- **The 2D stage (0.6.0)** lies over the 3D view on the same ground. Its colours are `--v3-check-a/-b` (squares under see-through), `--v3-flat-edge`, `-sel`, `-handle`, `-lost`, `-lost-ink`, in both themes. The eye and the lock in a layer's row are Lucide's,
  as two-colour pictures like the row's other icons (no masks). "New 2D" stands beside "New Scene from This Animation" (its letters a little closer), so the File panel has no extra row. The zoom list on the stage is the suite's list at the height of the view's other controls.
- **Shake panel (0.11.0)**: made only of what is there: the panels' switch, number fields, stopwatch, 24 high buttons and the timeline's twirl for "Single Axes". Without a shake it is one line, so the right column loses next to nothing. Pictures: `tools/look/pictures-shake.cjs`.
- **Drawing (0.6.1)**: the four tools, size and colour stand over the stage at the height of the zoom list; their icons are Lucide's from the kit. Frames are boxes in the drawing's row, the frame buttons come first in its panel. Ghosts: orange before, blue after.
- **Auto Key (0.7.0)** is the kit's switch with its word, in the timeline's bar for every kind of project: the knob's side tells the state, not only the green. To fit it in the old 380 (340 in a narrow window) the clock is 17 px, the speed list 46 wide,
  and "Graph Editor" is "Graph" there, with the full name in its tip. `auto-key.cjs` measures that everything fits.
- **What was not saved (0.7.0)**: a dialog with one row for each file, name in bold, kind, time and place as hints, and a two-part choice Restore or Delete; the main button counts what comes back, and a line above it names what is deleted.
- **Dots at limbs (0.9.0)**: pink (`--v3-pull`, `-on`, `-edge`), a colour nothing else in the 3D view has, with an edge in the ground's own shade so they show on a part of any colour; 11 px, 14 under the pointer, where they turn white with a pink ring in both themes. The bend's handle is a diamond on a dotted stem.
- **Graphs (0.10.0)**: one colour for each chosen part (`--gr-part-1` to `-8`), the same in all three graphs, in the bar at the left of its row in the timeline and beside its name. The eight were
  searched by computer so that they stay apart for red-, green- and blue-blind eyes on both grounds; the six R6 parts have the six furthest apart. From the ninth part on the colours come again with another
  shape of key (square, diamond, dot, triangle: 32 before anything repeats). With several parts the axes differ by their line (solid, long, short dashes); with one part they keep red, green and blue. A selected key is bigger and filled (`--gr-key`: yellow in dark, amber in light) with an edge. In the Value and Speed graphs the part clicked last has the thicker lines; in the Easing graph (id `transition`) the move being shaped has.
  The words above the plot are page text, so they break into lines instead of being cut off. When it gets narrow the word Height goes, then the buttons under the plot go on in a second line: none may be out of sight.
- **Graph tab (1.9.0)**: it opens with Value; the last one chosen is kept in `localStorage` (`r6anim.graph`), never in the file. A point is taken from 10 px away; points within 3 px are one spot, where the axis taken last comes first and a click takes the next. While one is held, words beside it give axis, frame and value (`#graph-tip`), and its name above the plot is lit. The height follows an edit made elsewhere, growing only while something is held, until the height is set by hand (Fit gives it back). The zoom of the time is at the left with the sizes of the timeline's (`--zoom-left`, `--zoom-glass`, `--zoom-gap`, `--zoom-wide`).
- **In-between slider**: the glass box lies over the foot of the right column, never over the 3D view, the stage or the timeline: the pose, the time and the playhead are what one looks at while it is open.
- **Icons of round glass buttons** stand above the light that follows the pointer in the light theme (`.iconbtn>.ic` in `app.css`): there that light is white and washed the gear out. In dark it is as the kit has it.
- **"Point Light"**, not "Light": in this app "Light" is the theme.
- **K44**: the window's title keeps "<file> - Armature", as before, so several files can be told apart.
- **X, Y, Z**: red, green, blue in both themes; in light they are darker so that they show on the light ground.

In a low graph with many curves only the part clicked last keeps dashes and hollow marks; the others have whole lines and full marks in full colour. Buttons that don't fit go on in a second line.

## Checks

`tools/tests/look.cjs` measures sizes and colours; `tools/look/window.cjs` asks Windows about the finished program's window, on a desktop nobody sees;
`tools/look/speed.cjs` and `pictures.cjs` (through `before-after.sh`) are the before and after, `scrub.cjs` scrubbing alone (only the frames in which the time moved: `speed.cjs`' "middle" mostly sees the empty frames between them), `pictures-3d.cjs` the pictures of models, bones, objects and lights. All of them open windows: run them through `tools/look/locked.sh`.
`tools/tests/look-fixes.cjs`, `look-fixes-2.cjs` and `look-fixes-3.cjs` hold what the review and the picture comparison of 0.3.0 found. `tools/look/room.cjs` = how much a window shows,
`morph.cjs` = the numbers under K43, `ending.cjs` = two copies at once, signing out and a crash with the finished program.
`look.cjs` also presses at both ends and in the middle of every control in four window sizes: the timeline's canvas lies over whatever sticks out of its left column.
- **Switches (1.8.0)**: on or off in the Sound tab is the name with the kit's switch beside it, 22 x 13, as one control (`.flip` in `sound.css`). In the bar it is a button with a body since 1.9.0, `--on` with a blue edge when on; in the panels and pages it has no pill. The four tools beside them stay one joined bar, each with an icon. On is the app's blue, the accent colour, not the kit's green; the off track is a quarter of `--ink`, because the kit's `--fill` was hardly seen at that size. Menus keep the kit's tick.
- **Sound (1.3.0)**: a panel like the others (`studio/dock.js`), a tab beside Timeline from the start; no button of its own in the timeline's bar. So the timeline always has the strip of tabs (24 high) over it.
