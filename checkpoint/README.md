# Checkpoint

All your Roblox games in one window: where each one stands, what is next, and its places one click away from Studio.

The version number is in `version.json`.

## Needs

Windows 10 or 11, Python 3.10 to 3.13.

The window is one shared program (Electron) that all the apps use. It is too big for GitHub, so it is not in here. The easiest way to get it is the `overarch-suite` repository, whose `setup.py` fetches it. With this repository alone: put it in a folder next to the `overarch` repository, then unpack `electron-v45.7.0-win32-x64.zip` from Electron's releases page into `overarch/shell/runtime` and copy `overarch/shell/program` to `overarch/shell/runtime/resources/app`.

## Start

```
pythonw Marquee.pyw
```

Your games are named in `games.json`, which is not in here. Copy `games.example.json` to `games.json` and fill it in; the file explains itself. `Marquee` was the first name of the app and lives on in some file names.

## Good to know

Personal data, settings, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`. Two tests check the owner's own list of games and fail without it.

## Licence

Free to use, but not open source. You may install and use Checkpoint. You may not change it, share it or use its code without archduchy's own permission: see [`LICENSE.txt`](LICENSE.txt). There is no warranty. Parts made by others keep their own licences (`THIRD-PARTY-NOTICES.md`).

Checkpoint is independent: not made, sponsored, approved or supported by any other company named here. Other names belong to their owners and only say what is used or works together. Roblox and Roblox Studio are trademarks of Roblox Corporation.
