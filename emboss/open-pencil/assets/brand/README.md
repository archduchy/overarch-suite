# Emboss logo

The mark here is Emboss's own: an open square frame with a blue dot. Everything the app shows (tab icon, installed app, start screen, home, header, dialogs, desktop icons) is made from this folder.

## Change the logo

1. Save the logo as `mark.svg`, over the one here. Any plain SVG works: a square canvas, a transparent background, no text (outline it), no linked images. Leave the tile out; step 2 draws it.
2. Set the tile's colour, `background`, in `tools/generate/brand/src/config.ts` as `#RRGGBB`. `monoLight` and `monoDark` beside it colour the one-colour versions.
3. Run `bun run generate:icons`. Reload the app; a browser may hold the old tab icon until its cache is cleared.

Optional files, each used in place of what the generator makes from `mark.svg`:

| File                  | Used for                                  | Without it                                                               |
| --------------------- | ----------------------------------------- | ------------------------------------------------------------------------ |
| `mark-micro.svg`      | Tab icons, 16 to 48 px: a simpler drawing | `mark.svg`                                                               |
| `mark-dark.svg`       | The bare mark on dark surfaces            | `mark.svg`                                                               |
| `mark-micro-dark.svg` | The small bare mark on dark surfaces      | `mark-micro.svg`, or `mark-dark.svg` when there is no small drawing       |
| `mark-mono.svg`       | The one-colour silhouette                 | `mark.svg`, filled with one colour; white areas inside it are filled too |

The size of the mark on its tile is `tileScale` (browser and in-app), `appScale` (desktop, touch), and `maskableScale` in the same config. A mark that fills its canvas is made smaller by itself where a phone crops the icon to a circle.

The app itself only shows the tile, `brand/app-icon.svg`, through `BrandMark` with `variant="app-icon"`. The current mark is nearly white, so the bare `mark` variant shows on dark surfaces only.

## Generation

```sh
bun run generate:icons                    # All targets
bun run generate:icons --target web       # App/browser/PWA
bun run generate:icons --target docs      # Documentation
bun run generate:icons --target desktop   # Native PNG/ICO/ICNS
bun run generate:icons --force            # Ignore the content cache
bun run check:icons                       # Fresh generation, contracts, reproducibility, types
bun test tools/generate/brand/tests
```

Generation is local using pinned RealFaviconGenerator/Sharp and Tauri versions; no hosted generator or credentials are needed. Generated assets and the cache are ignored by Git. Only the artwork, settings, code, and tests are tracked.

Vite ensures web assets before app dev/build. VitePress ensures docs assets before docs dev/build. Storybook prepares the assets for its stories. Tauri's dev/build hooks prepare native icons before compilation. Direct Cargo commands bypass those hooks: run `bun run generate:icons --target desktop` before `cargo check` or `cargo build` on a fresh checkout. No icon generation runs in the shipped application.

Outputs are owned by `tools/generate/brand/src/config.ts`: `public/brand/`, `packages/docs/public/brand/`, the root ICO/Apple Touch files in each public directory, and `desktop/icons/`. The app's manifest remains in `vite/pwa.ts`; docs intentionally do not receive an installable-app manifest. Web assets never symlink into desktop output.

Preparation fingerprints the artwork, generator code/settings, lockfile and runtime/tool versions, verifies output hashes, and skips unchanged targets. Missing or corrupted outputs regenerate. A cross-process lock serializes concurrent builds; each file is published atomically and the cache is written last. Destination symlinks are rejected. Native ICNS frame ordering is normalized without re-encoding images.

`tests/e2e/brand/icons.spec.ts` checks the browser assets without a stored picture, so a new logo needs no test change.
