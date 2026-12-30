# Painting on pictures

`editor.pictures` opens the picture a layer shows for painting. The pixels are tiles of
`@open-pencil/pixels`; this folder keeps them in the document, on the canvas, in the undo history,
and safe from a crash. A document nobody paints in loads none of it: `create.ts` is the small part
that is always there, and `engine.ts` is imported with the first picture.

## Using it

```ts
const can = editor.pictures.canOpen(nodeId) // { ok: true } or { ok: false, reason }
const session = await editor.pictures.open(nodeId) // also editor.pictures.session

const stroke = session.beginStroke({ size: 20, hardness: 1, flow: 1, spacing: 0.1, opacity: 1, color: [255, 0, 0] })
stroke.add([{ ...session.toPixel(canvasPoint), pressure: 1 }])
stroke.end() // one undo step; stroke.cancel() puts the exact pixels back

await session.apply('Fill', (grid, selection) => fillPixels(grid, selection, paint))
session.setSelection(rectangleMask(session.width, session.height, box), 'Select')
await session.close()
```

- `beginTransform()` moves, scales, turns or skews the selected pixels. Each `setMatrix` counts from
  where they were lifted, not from the last preview.
- `copyPixels`, `cutPixels` and `pastePixels` take and give a PNG with its place. The clipboard
  itself is the app's.
- `addEmpty` and `turnInto` make new pictures; `turnInto` keeps the layers, hidden.
- `editor.pictures.copyToNewLayer()` puts the selected pixels on a layer of their own above the open
  one, in the same place. The session stays open.
- `subscribe` tells of `'pixels'`, `'selection'` and `'closed'`.
- `openPictureOf(graph)` in `open-sessions.ts` gives the open picture to code without an editor.
- `onNotice` gives sentences the person should read, such as that old steps can no longer be undone.

## What to know

- **One picture is open at a time.** Opening another closes the first. A session also ends when its
  layer goes, when undo or an edit gives the layer a picture painting does not know, and when the
  document is shared. Listen for `'closed'`.
- **`session.grid` is read only.** Tiles are shared with undo, so changing one in place changes the
  past. Every change goes through a stroke, `apply` or a transform.
- **`apply` rejects** when the picture changed while the edit was being worked out.
- **A big brush** (400 px and more on a picture of a million pixels) is only shown while it is
  drawn; workers make the pixels. `grid` and `colorAt` have them a moment after `end()`, and so does
  the undo history. Whatever comes next waits for them; `editor.pictures.drawing` tells.
- **Undo may take a moment** when a state has left memory for the journal; `apply` waits for it.
- **Blend modes are upper case** (`'NORMAL'`), and colours are `[r, g, b]` from 0 to 255.
- **Points are in pixels of the picture.** `toPixel` and `toCanvas` know crop, tiling, rotation and
  flips. Filters of the fill apply after painting, so `colorAt` gives the colour without them.
- **Only the painted layer changes.** Others with the same picture keep theirs. The instances of a
  component follow when a stroke ends, not while it is drawn.
- Reasons and undo labels are plain English; an app that translates maps them itself.

## How it works

- `store.ts`, `images.ts`: every state is named `px-` and 32 hex digits. `graph.images` becomes a
  map that makes a state's PNG when somebody reads it, so everything that reads images works. A save
  writes only the states layers show, named by their bytes; no file has a `px-` name. When the
  pixels of a shown picture are nowhere, the save fails with `UnreadableImageError`, whose message is
  for the person, and the file on disk stays as it was.
- `host.ts` is what a session needs of the engine; `waiting.ts` keeps strokes, undo steps and edits
  that take a while in order, and lets go of all that wait when a session ends.
- `show/`: one texture for each level of a picture, to which only changed parts are sent. A new
  renderer, as after a lost GPU context, builds its own.
- `big-stroke.ts`, `work/strokes/`: a big brush. The pen's points are kept, so when the pixels are
  needed at once or a worker stops, the page draws the stroke itself, to the same bytes.
- `limit.ts`: past the memory limit, states far from the present leave memory for the journal. A full
  journal is tidied first; only when that is not enough, or there is no journal, do steps go from the
  history, oldest painting first. Steps that changed the design stay.
- `journal/`, `work/`: after each stroke its new tiles are written to the browser's private storage
  by a worker, under the id of the document's recovery copy. After a crash the copy is opened and
  `recover()` puts the later strokes back as one undo step.

The host calls `keepJournal` once, `saved()` after a save that holds everything, `recover()` after
opening a recovery copy, `discard()` when nothing painted needs saving any more, and `dispose()` when
the document closes, which leaves the journal where it is. A journal helps only beside a copy of the
document, so the host makes one when `opened` is called and may take an unneeded one away on `closed`.

A shared document cannot be painted on, but one that was painted before can be shared. The room, and
so every guest, gets each picture under the name of its bytes (`collab/src/node/painted.ts`), while
the host keeps the `px-` names, so undo still works.

Undone states stay in the room and in memory for a redo, so whoever is on the board can read them until
it ends. Files leave them out: every painted picture has a mark in its bytes
(`scene-graph/src/painted-pictures.ts`), and a save drops marked ones nothing in the document uses.
Pictures that came as files stay, used or not, and so do those already in the file a save reuses.
