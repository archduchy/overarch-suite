# Foley, first version (design, 2026-12-24)

One window that finds every sound and asset on this PC, plays or shows it, says what its license is and who uses it, and copies it into a project.

## Screens (one page; since 1.1.0 the types are the tabs of the top bar)

1. **Library**: search field (`-word` leaves a word out), type chips (All, Sounds, Music, Icons, Textures, Models, Effects, Other) with counts, filter pills (source, license, length or size, folder, collection, sort), results as a list or as tiles. Loads 100 at a time while scrolling.
2. **Details** (right side): preview (waveform and play, picture, animated flipbook, picture of a model or a plain placeholder), license with where that came from, credit line, where the file is, which projects have it, star, collections, "Send to project".
3. **Send** (dialog): project, subfolder, then the exact list of what is copied where. Copy only after that list is on screen.
4. **Scan** line: last scan, progress, Stop.
5. **Look through this PC** (since 1.5.0, beside Scan, in the empty library and in Settings, Folders): what lies on each drive by kind, the folders that hold it with ticks, what was left out and why. "Add to library" puts the ticked folders on the list and starts a scan.

## Measured first (2026-12-24)

| Source | Files | Space |
|---|---|---|
| `sounds` | 4,586 | 152.5 GB |
| `content\assets` (3D packs, 724 sounds) | 49,757 | part of 77 GB |
| `toolkit\library` | 713 | 1.0 GB |
| `ui design` | 1,091 | 0.3 GB |
| `assets` | 198 | 0.04 GB |

About 40,000 files worth finding, so SQLite with its own full-text search is enough. Hashing 152 GB is not: only files whose exact size also turns up inside a project are hashed.

## Data

- `data/index.db`: rebuilt from the disk at any time. `data/mine.db`: stars and collections, by path, never touched by a scan. `data/cache/`: thumbnails, sound previews, waveforms; oldest go first when it is over its limit.
- `settings.json`: sources, catalogues, where projects are, cache limit.
- **Scan worker**: one separate process below normal priority with 8 reading threads (idle priority never got a turn on this PC while other work ran), started only by the Scan button, tied to the window through its input pipe. Steps: walk the folders, read lengths and sizes of new or changed files, read the catalogues, group models, look for copies in projects. Everything is saved in small steps, so a stopped scan goes on where it was.
- **License**, first match wins: manifest beside the file, info file beside it, license file in its pack, toolkit registry and sound scraper list, sound catalogue of Sample Game, `LICENSES.md` of content, license text of a Sonniss bundle. Where two disagree, both are shown. Nothing found: "Unknown". A file that names several licenses: "Several licenses", never the friendliest one.
- **Used in**: same content (size and SHA-1) inside a project folder, or a game named in the toolkit registry. Never by name.
- **Models** that come in several formats are one result; the details list every format.

## Look through this PC (1.5.0)

- One worker (`app/inventory.py`), three threads for each fixed drive, tied to the window like the scan. It lists folders and keeps only sums, so memory grows with the folders that hold something, not with the files. The type of a file comes from the same rules as in a scan (`scan.guess`).
- Left out, and counted on the page: Windows, programs and games, what other apps keep for themselves, temporary files, hidden and system folders, links, whatever is only online, folders without access. USB sticks, network drives and discs are not looked through.
- Summed up: a folder takes in what lies below it while that stays one thing; a folder that holds many unlike ones is split. At most 500 rows, folders with fewer than a handful of files are one line at the end.
- Stopped or closed: what was found so far is kept and marked. A row that stands in the library already, lies in such a folder or holds one can't be ticked and says so.
- An idea that waits for the owner, not built: installed programs and plug-ins in the same inventory.

## Safety

- No web port and no network: previews go through the window's own bridge. Sounds that a browser cannot play, or that are large, are turned into a small preview by ffmpeg.
- The page sends a fixed list of actions with ids; Python checks each. Text from files is only ever shown as text.
- Copying is the one write outside this folder: only a list that was shown first, only into the picked project, new files only (written under a temporary name, then renamed, which fails if the name is taken). A taken name gets a number, an identical file is skipped. Files a model names come along only when they are textures, `.bin` or `.mtl` and their own folder passes the same checks. Each send adds one new `Foley credits <date>.md`.
- Dragging a file out or copying it (since 1.4.0) hands other programs the name of the original, as a copy only; what is written is written by them. Python decides by id: a file of the list, still there, really inside one of the source folders.

## Left out of the first version

Downloading, uploading to Roblox, editing, similar-sound search, turning models round in 3D, pictures for models that have none, watching folders for changes. (Dragging files out of the window came with 1.4.0.)
