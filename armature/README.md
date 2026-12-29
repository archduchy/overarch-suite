# Armature

Posing and animating Roblox R6 characters by hand, in the style of After Effects: a 3D view with rings and arrows, a timeline, graphs, scenes with a camera, your own 3D models, 2D projects, and export as video, pictures or a file for Roblox Studio.

The version number is in `app/package.json`. The app was called R6 Animator before; the save folder `Documents\R6 Animator\Animations` and a few other names stay that way, so that older files go on working.

## Needs

Windows 10 or 11. Blender 4.2 or newer only for `.fbx` and `.blend` models.

## Start

The `setup.py` of the `overarch-suite` repository fetches the window program (Electron) and puts a finished Armature into `beta\`. Then:

```
beta\Armature.exe
```

With this repository alone: unpack `electron-v45.7.0-win32-x64.zip` from Electron's releases page into `beta`, rename `electron.exe` to `Armature.exe`, delete `resources\default_app.asar` and copy the folder `app` to `beta\resources\app`.

How to use it is in `docs/READ ME FIRST.txt`.

## What is where

- `app/out/main`, `app/out/renderer`, `app/out/shared` the program. `index.js` and `index-BarETlm1.js` are built files; there is no separate source for them, so changes go straight into those.
- `tools/` checks, tests and the build script. `tools/build.py` and the tests in `tools/tests` also need the first version of the app and a runtime in `test-runs/runtime`, which are not in here.
- `logo/`, `icon/` the logo.

## Good to know

Animations, settings, safety copies, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`.

The built-in weapons have plain colours in this version: their pictures are left out.
