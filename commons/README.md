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

## Good to know

Personal data, settings, backups and built programs are left out on purpose. Parts made by others are named in `THIRD-PARTY-NOTICES.md`.
