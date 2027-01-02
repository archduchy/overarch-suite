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

Import only animations you made or have permission to use.

## What is where

- `app/out/main`, `app/out/renderer`, `app/out/shared` the program. `index.js` and `index-BarETlm1.js` are built files; there is no separate source for them.
- `tools/` checks, tests and the build script. `tools/build.py` and the tests in `tools/tests` also need the first version of the app and a runtime in `test-runs/runtime`, which are not in here.
- `logo/`, `icon/` the logo.

## Good to know

Animations, settings, safety copies, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`.

The built-in weapons have plain colours in this version: their pictures are left out.

## Licence

Free to use, but not open source. You may install and use Armature. You may not change it, share it or use its code without archduchy's own permission: see [`LICENSE.txt`](LICENSE.txt). There is no warranty. Parts made by others keep their own licences (`THIRD-PARTY-NOTICES.md`).

Armature is independent: not made, sponsored, approved or supported by any other company named here. Other names belong to their owners and only say what is used or works together. Roblox and Roblox Studio are trademarks of Roblox Corporation. Adobe and After Effects are trademarks of Adobe.
