# Overarch suite

All the apps of the Overarch family in one place. Each folder is a full copy of that app's own repository.

| Folder | App | What it is for |
|---|---|---|
| [`overarch`](overarch) | Overarch | The hub that shows, opens and closes all the others |
| [`keystone`](keystone) | Keystone | Writing long novels |
| [`relay`](relay) | Relay | One board for every Claude Code session on this PC |
| [`easel`](easel) | Easel | Looking through and versioning pixel art and animations |
| [`emboss`](emboss) | Emboss | Designing screens and interfaces, built on OpenPencil |
| [`armature`](armature) | Armature | Posing and animating Roblox characters by hand |
| [`checkpoint`](checkpoint) | Checkpoint | All your Roblox games in one window |
| [`foley`](foley) | Foley | Finding every sound and asset on this PC |
| [`airtime`](airtime) | Airtime | Post calendar, drafts and results for a video project |
| [`tether`](tether) | Tether | This PC on your phone, over your own Wi-Fi |
| [`commons`](commons) | Commons | A shared whiteboard you host yourself |

## Install the apps

The easy way: [download the installer](https://github.com/archduchy/overarch-suite/releases/latest), one `.exe` file for Windows 10 or 11 (64-bit). Open it and click Install. Everything the apps need is inside. Emboss is not in it yet.

The file isn't signed, so Windows may warn you about an unknown publisher. The download page says what to do then, and gives the checksum of the file.

## Get the source code

You need Windows 10 or 11, [Python](https://www.python.org) 3.10 to 3.13 and [Node.js](https://nodejs.org) 24 or newer.

```
git clone -c core.longpaths=true https://github.com/archduchy/overarch-suite
cd overarch-suite
python setup.py
pythonw overarch\Overarch.pyw
```

Clone it into a short folder such as `D:\apps`: some of Emboss's file paths are long.

`setup.py` installs the Python packages, fetches the window program all apps share (Electron, about 120 MB, checked against its published checksum), puts Armature together and fills in the folders of your PC. Run it again whenever you like: it leaves lists you filled in yourself alone.

Two apps need one more step:

- **Tether:** double-click `tether\Start PhoneRemote.bat` once. It sets up its own packages.
- **Emboss:** has to be built first, see [`emboss/README.md`](emboss/README.md). Then delete `overarch\apps.json` and run `setup.py` again, so that it joins the hub's list.

## Get a new version of the source code

```
git pull
python setup.py
```

## What is not in here

Nobody's personal data: no novels, drawings, designs, videos, sounds, boards, sign-in data, keys or backups. Each app starts empty. Built programs are left out too: they are only in the installer.

Parts made by others are named in each app's `THIRD-PARTY-NOTICES.md` or `LICENSE`. No licence is given for the rest: please ask before you pass it on.
