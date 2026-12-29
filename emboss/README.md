# Emboss

A design editor for working by hand and together with a coding agent.

Emboss is built on [OpenPencil](https://github.com/open-pencil/open-pencil) by Danila Poyarkov and OpenPencil contributors (MIT licence, commit `dabfacd`). It is its own copy: nothing published under OpenPencil's name is Emboss.

The version number is in `app/version.json`.

## What is where

- `open-pencil/` the editor: OpenPencil's source with Emboss's changes. OpenPencil's licence is in `open-pencil/LICENSE` and also in `LICENSE` here.
- `app/` Emboss's own launcher, window and build scripts.
- `logo/` the logo.
- `tools-local/` helper scripts the build uses.

## Needs

Windows 10 or 11, Git for Windows, Node.js 24, Bun 1.5.0, Python 3.10 or newer, and the shared window program (Electron). `app/lib/make-window.mjs` looks for that program in `overarch/shell/runtime` beside this folder. The `setup.py` of the `overarch-suite` repository fetches it.

## Build and start

```
cd open-pencil
bun install
cd ..
node app/build.mjs
app\Emboss.exe
```

More is in `app/README.md`.

## Good to know

Designs, settings, sign-in data, backups and built programs are left out on purpose. So are OpenPencil's GitHub workflows, so nothing runs by itself on GitHub. Two large test designs of OpenPencil (`material3.fig`, `nuxtui.fig`, 143 MB together) are left out as well; the tests that read them need them from OpenPencil's repository.

Emboss can export to Roblox. It is not made, approved or supported by Roblox.
