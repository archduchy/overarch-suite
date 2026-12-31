# @open-pencil/pixels

The pixel engine behind picture editing: painting, filling, selecting and moving pixels. It knows
nothing of the page, the scene graph or Vue, so it runs the same in the page, in a worker and in
tests.

## Rules

- A picture is a `TileGrid`: tiles of 256 × 256 pixels, straight RGBA, 8 bits each. A tile that is
  not there is empty.
- **Nobody writes into a tile that already exists.** A change makes new tiles, so undo, copies and
  workers can keep the old ones. `grid.clone()` costs next to nothing.
- Every change ends in a `TileEdit` (tiles before, tiles after), without tiles that stayed the same.
  `applyEdit(grid, edit, 'undo' | 'redo')` goes back and forth, byte for byte.
- Everything takes a selection, a `Mask` of 0 to 255 per pixel, or `null` for the whole picture.
- The same input always gives the same bytes. Nothing is random.

## What is where

| Folder          | What it does                                                                     |
| --------------- | -------------------------------------------------------------------------------- |
| `tiles`, `edit` | `TileGrid`, places of tiles, edits, `undoOnlyBytes` for the memory limit         |
| `mask`          | Selections: shapes, wand, colour range, grow, feather, smooth, border, outline    |
| `blend`         | Blend modes; `paint` for one colour, `compose` for many, `quick` for the preview, `mix` for whole tiles without rounding |
| `stroke`        | Pen points to dabs to pixels: `Stroke`, and `SplitStroke` for big brushes        |
| `fill`          | Fill, paint bucket, gradients                                                    |
| `transform`     | Taking pixels out and putting them down through a matrix                         |
| `png`           | PNG in bands of 256 rows, so only changed bands are packed again                 |
| `journal`       | The crash journal: tiles by content, states as lists of tiles                    |
| `worker`        | Jobs for workers: `serve` in the worker, `WorkerPool` in the page                |
| `work`          | Slow work tile by tile: `workTiles`, and the list of its kinds                   |
| `cutout`        | Layer masks, quick selection, edge lasso, two lines, refining, fringe, trimming  |
| `color`         | Colours under see-through pixels: `bleedEdges`                                   |
| `settings`      | Rules and checks for settings that are stored in files                           |

## Which of them write into the grid

| Function                                                     | Grid                                       |
| ------------------------------------------------------------ | ------------------------------------------ |
| `Stroke`, `Transform`                                        | Shows its work in it until `finish`/`cancel` |
| `SplitStroke`                                                | Untouched; only the preview's level changes |
| `fillPixels`, `bucketFill`, `gradientFill`, `deletePixels`, `placePixels` | Untouched; apply the edit     |

```ts
const grid = await decodeInBackground(pool, file)
const selection = featherMask(wandMask(grid, 40, 60, { tolerance: 20 }), 3)
const edit = fillPixels(grid, { color: [200, 40, 90], opacity: 1 }, selection)
applyEdit(grid, edit, 'redo')
```

## Big brushes

`Stroke` is the simple way and the measure for everything else. For big brushes `SplitStroke` shows
the stroke on the level that is on screen, while workers work it out at full size. Its result is
the same as that of `Stroke`, byte for byte; `tests/stroke/split-stroke.test.ts` holds it to that.

```ts
const stroke = new SplitStroke(grid, brush, selection, pool, { level, scale: 0.5, view })
stroke.add(x, y, pressure) // for every pen point, in full size pixels
const changed = stroke.flush() // once per frame, also while `stroke.unfinished`
const edit = await stroke.finish()
applyEdit(grid, edit, 'redo')
stroke.endPreview() // then make the level's changed tiles from the grid again
```

- The grid must not change between the start of the stroke and applying its edit, so the next
  stroke on the same layer waits for `finish`.
- The preview's selection has the size of its level: `shrinkMask(selection, 1)` for half size.
- After zooming or moving the view, call `show` with the new level.

## Workers

A worker's file is one line: `serve(self)`. The one that keeps the journal gets its file too:
`serve(self, { openJournal: async () => new JournalLog(handle) })`. The page makes the workers,
puts them into a `WorkerPool`, and calls `pool.close(error)` when one of them crashes; everything
still open then fails with that error instead of waiting for ever. Tiles are copied to workers in
slices of about 4 ms.

## Slow work

`workTiles` does one kind of work for a list of tiles, shared out over the workers of a pool, or on
the page in slices when the pool is `null`. The bytes are the same.

```ts
const settings = refineKind.check(stored) // fills in, or throws a RangeError
const inputs = { pictures: {}, masks: { mask } }
await workTiles(pool, refineKind, settings, inputs, keys, (key, { mask: tile }) => {
  if (tile) refined.tiles.set(key, tile)
  else if (tile === null) refined.tiles.delete(key)
}, { signal, first: onScreen, onProgress })
```

| Kind         | Looks at                                             | Makes            | How far it looks                         |
| ------------ | ---------------------------------------------------- | ---------------- | ---------------------------------------- |
| `layer-mask` | `mask`, and `picture` when the mask is to be applied | mask or picture  | feather                                  |
| `refine`     | `mask`                                               | mask             | smooth, shift and feather together       |
| `fringe`     | `picture`, `selection`, `cover`                      | picture          | `width` + 1.5 × (`width` + `reach`)      |
| `two-lines`  | `picture`                                            | mask and picture | the tile, and once the tiles along the lines |
| `bleed`      | `picture`, `selection`                               | picture          | `distance`; everything for an average that isn't given |

- **An answer of `undefined` means "as it was", `null` means "empty now".** Never write into a tile
  that was handed over.
- After a stop the promise fails with the signal's reason, `take` isn't called again, and no job is
  left open. A tile that is being made is finished first.
- Inputs may be painted on afterwards, but a stroke that is still going on writes into its own
  tiles: give `workTiles` the grid only between strokes.
- `tilesToRedo` says which tiles to make again after a change of an input.
- Work that needs a whole picture runs in one worker of its own if the pool has `own`, which is
  ended on a stop. Give `bleed` its `average` (`averageInSlices`) and it is shared out instead.
- `onIdle` of a pool is also called between two tiles; wait a while before ending the workers.
- A new kind gets its line in `work/kinds.ts`. Kinds are loaded with `import()`, so a worker's file
  has to be built as a module.

`QuickSelection` works on the page, for a moment in each frame:

```ts
quick.add(x, y) // for every pen point
const changed = quick.flush(6) // once per frame, for about 6 ms, also while `quick.waiting`
quick.flush() // at the end
```

## Moving big selections

`Transform.preview` works on real pixels, which takes too long for every frame when the selection
is very large. Then show `lifted.pixels` through the matrix above the picture with `lifted.hole`
applied, and call `preview` once at the end.

## Checking

`bun test tests` in this folder; `bun run bench` measures on a 4000 × 4000 picture.
