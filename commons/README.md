# Commons

A shared whiteboard that you host yourself. One person starts it, the others open a link in their browser and work on the same board.

The version number is in `version.json`.

## Needs

Node.js 22.13 or newer; for its own window also Windows and Python 3.10 to 3.13.

## Start

```
npm ci --omit=dev
start-host.cmd
```

On Mac and Linux: `sh start-host.sh`. More ways to host it are in `docs/hosting.md`. Boards, links and the host key are kept in `data/` and never belong in a repository. PDF.js is in `app/page/pdf` with its licence files.

## When you host a board

You are the host: what people put on your board is on your PC, and you are responsible for it. Give the link only to people you know. If somebody puts up something illegal or something that isn't theirs, delete it and send the person away. Older versions of a board stay on your PC, some of them for as long as the board is there. To remove something from those too, move the whole board to the bin and delete it there for good.

If you turn on "Internet", the connection runs through Cloudflare and Cloudflare's own terms apply. Quick tunnels are for trying things out. For a board that stays online, use your own Cloudflare tunnel.

## Good to know

Personal data, settings, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`.

## Licence

Free to use, but not open source. You may install and use Commons. You may not change it, share it or use its code without archduchy's own permission: see [`LICENSE.txt`](LICENSE.txt). There is no warranty. Parts made by others keep their own licences (`THIRD-PARTY-NOTICES.md`).

Commons is independent: not made, sponsored, approved or supported by any other company named here. Other names belong to their owners and only say what is used or works together.
