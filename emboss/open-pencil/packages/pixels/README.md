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
| `blend`         | Blend modes; `paint` for one colour, `compose` for many, `quick` for the preview |
| `stroke`        | Pen points to dabs to pixels: `Stroke`, and `SplitStroke` for big brushes        |
| `fill`          | Fill, paint bucket, gradients                                                    |
| `transform`     | Taking pixels out and putting them down through a matrix                         |
| `png`           | PNG in bands of 256 rows, so only changed bands are packed again                 |
| `journal`       | The crash journal: tiles by content, states as lists of tiles                    |
| `worker`        | Jobs for workers: `serve` in the worker, `WorkerPool` in the page                |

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

## Moving big selections

`Transform.preview` works on real pixels, which takes too long for every frame when the selection
is very large. Then show `lifted.pixels` through the matrix above the picture with `lifted.hole`
applied, and call `preview` once at the end.

## Checking

`bun test tests` in this folder; `bun run bench` measures on a 4000 × 4000 picture.
