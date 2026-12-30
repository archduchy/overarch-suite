# Emboss

One icon opens Emboss in its own window. Claude can work in the same document, or without a window while you do something else.

## Open it

Double-click **Emboss** on the Desktop, or `Emboss.exe` in this folder. If the window is already open, a second double-click brings it to the front.

The first time, run this once. It makes the Desktop icon and lets Windows open `emboss:` links with this copy, for your Windows account only:

    powershell -ExecutionPolicy Bypass -File "make-shortcut.ps1"

To open a design from Windows, drop the file on `Emboss.exe`, or right-click it, choose **Open with** and pick `Emboss.exe`. It opens in a tab of the window. Emboss does not make itself the program for `.fig` files; "Always" in that Windows dialog does.

## Links to a board

A link such as `emboss://join/1/...` invites to a board somebody hosts. Clicking one opens Emboss, or brings the open window to the front, and Emboss asks whether you want to join. A link can do nothing more than that, and anything that is not exactly such a link is refused with a message.

Without the step above, paste the link in Emboss under "Join a board". To take the links part back:

    powershell -ExecutionPolicy Bypass -File "make-shortcut.ps1" -RemoveLinks

A link holds the secret of the board. It goes from `Emboss.exe` to the window through memory only: not through a log, a file, the window's address or a command line that stays. Windows itself puts it on the command line of the `Emboss.exe` it starts, which ends at once for that reason. It waits two minutes for the window at most, and one window gets it, once.

## Give Emboss to a friend

    node "build-friends.mjs"

It takes the build in use (so run `build.mjs` first), and makes the folder `dist\Emboss` and `dist\Emboss.zip`, about 210 MB. `Setup prompt.txt` lands beside them (its source is `friends\Setup prompt.txt`). `--out <folder>` puts all three elsewhere. Send the zip and the text of the prompt, which your friend pastes into Claude Code on their PC.

- **With the prompt**, Claude unpacks the zip to `%USERPROFILE%\Emboss` (an update keeps the old folder under another name) and leaves an empty file `app\ai-setup-off` there. While that file lies beside `config.json`, the first start does not open the "connect your AI" welcome; AI can still be set up in Settings. It then connects Emboss to the friend's Claude Code for all their projects (`claude mcp add --scope user emboss`), and says so only after the connection answered. The friend starts Emboss themselves.
- **Without the prompt**, your friend follows `READ ME.txt` in the zip, and the welcome appears once.

- Your friend needs Windows 10 or 11 and nothing else: the window and Node.js are inside, and no browser is needed. Their settings are in `%USERPROFILE%\.emboss`, and Claude's folder for designs is `%USERPROFILE%\Emboss designs`. Copies from before 2026-12-23 kept the settings in `%LOCALAPPDATA%\Emboss`: the first start takes them over and leaves the old folder. AppData does not work any more, because Windows shows programs started by the Claude app a private copy of it.
- Nothing of yours is in it. Only files named in `build-friends.mjs` go in, and the result is searched for your user name, this PC's name, your folders, your git name and address, and keys. If anything is found, no copy is made. A new library file must be added there and in `lib\check-friends.mjs`.
- Claude's connection is in it: `app\mcp.mjs`, run by the copy's own Node.js, and the server in `app\build\mcp`. `mcp.mjs --check` says whether it answers without opening a window, and `mcp.mjs --quit` ends running connections before an update. Without the prompt, `READ ME.txt` says how to connect by hand.
- It uses the ports 1494 and 7694 (yours are 1490 and 7690), so it can run beside your own Emboss.
- `licences\` holds the licences of Emboss, its parts, Node.js, and the window (Electron and Chromium).
- The program is not signed, so Windows warns the first time. On a PC with Smart App Control on, Windows does not let it start at all.
- Virus protection can stop a program that nobody signed. If it takes one away or lets nobody read it, `build-friends.mjs` says so and makes no copy.
- For another version of Node.js, take over the text of its licence to `friends\node-licence.txt`.
- Both of you need the same version of Emboss: send a new zip after an update.

## Update it

After the app's code changed:

    node "build.mjs"

This takes a few minutes. The app keeps working on the old version meanwhile. The new version is used the next time you open the app, and only if every step worked. To go back to the version before:

    node "build.mjs" --back

A build that another copy made and tried (the trial copy, or `beta\`) goes in use here in seconds, with the number that `version.json` says:

    node "build.mjs" --take "<copy>\data\builds\<id>"

`build.mjs` also makes the window (`window\`) from the code in `launcher\window` and the Electron runtime that `lib\make-window.mjs` names. Only its changed files are replaced, so Emboss may stay open; the old ones wait in `window-old\` until the next build. If virus protection took a program away, the build says so and Emboss keeps the version it had: look at what the protection says before you build again.

`--quick` skips rebuilding the packages, for when only the editor's own code changed.

## Version number

`version.json` holds the only one. Raise it once for each finished version: the last number for fixes, the middle one for new features, the first for a new generation of the app. It is raised with every release. Overarch reads it. `build.mjs` puts it into the editor (Settings > General > About) and into what Claude is told, and records it in the build's `build.json`. The friends' copy gets the number of the build it is made from. `build.mjs --back` writes the number of the build it returns to into `version.json`, and the newer one when you go forward again; a build from before 2026-12-23 counts as 0.19.0. So after going back, look at the number before you raise it for the next build. The versions in the code's own `package.json` files are OpenPencil's and stay.

## Change the logo

The icon is one file, `icon\emboss-2.ico` (`emboss.ico` is the old stand-in). It should hold sizes from 16 to 256 pixels.

1. Save the new icon as a **new name**, such as `icon\emboss-3.ico`, and put that name under `icon` in `config.json`, in `lib\config.mjs`, and for the friends' copy in `build-friends.mjs` and `lib\check-friends.mjs` (the tests name it too). Windows remembers icons by file name, so the same name can keep showing the old picture.
2. Run `node build.mjs`, then the icon script above again.
3. If the taskbar still shows the old picture, change `appId` in `config.json` too (for example `Emboss.App.3`), build again, and pin the app again if you had pinned it.

## Claude

Claude Code starts this command by itself once it is in its settings:

    {
      "mcpServers": {
        "emboss": {
          "command": "node",
          "args": ["mcp.mjs"]
        }
      }
    }

It works whether the app is open or not. With the window open, Claude works in it, in the document you have open; on the Home screen there is none, so open one first or ask Claude to make a new one. Without it, Claude works in an editor you do not see, and no window comes up by itself.

- **To see it**, say so ("show me Emboss"): Claude then calls the tool `show_window`. Or open Emboss with its icon as always. Either way the window has the documents Claude had open, with their unsaved changes. Claude's running calls get up to 15 seconds to finish first, and the next ones wait for the window. Only undo starts anew.
- Presenting, sharing or joining a board and publishing a library need you at the window, so without one Claude hears that it has to be shown first.
- The editor without a window is the same program with the same profile, and only one of the two runs at a time (`lib\editor.mjs`, `lib\hidden.mjs`). It ends with the helper, 10 minutes after Claude last did something. The documents open last (up to 8, unsaved changes included) come back with the next call or window.
- If it breaks off, unsaved work comes back under the same document IDs, so Claude goes on where it was, and each Claude session hears once what came back and which files it has to open again (`run\open-documents.json` keeps track).
- `mcp.mjs`, `lib\` and the server are the same files here and in the copy for friends; only `config.json` differs, and a test compares them.

Claude can do nearly everything the editor's panels and menus do, and one undo takes back one step of Claude's. It cannot share a board, see its link, let a guest in or join one: it can only open the panel where you do that. Deleting saved versions stays with you too.

## The window

Emboss has a window of its own, `window\Emboss.exe`. It is made with Electron and has its own Chromium inside, so Emboss needs no browser on this PC. It remembers its size and place (`data\run\window-profile-place.json`). Microsoft Edge is never used, not even when it is the only browser.

- **If the window cannot open**, it is tried twice, and then the same start goes on in a browser on this PC, with your work: the default one if it can show Emboss, otherwise Chrome, Brave, Firefox or another one it finds. After a day Emboss tries its window again; after three such days it leaves it until a new version. `data\logs\server.log` says why it failed. With no browser on the PC, Emboss says what to do.
- **To use a browser instead**, put `"browser": "C:\\...\\program.exe"` in `config.json`. **Those built on Chromium** show Emboss in a window like a program. **Firefox and its relatives** show it as a normal page. Saving puts a new file in your downloads each time there (`Card.fig`, `Card(1).fig`), since Firefox does not let a page write to a file you chose, and fonts installed on this PC are not offered.
- **When Emboss moves** from a browser to its window, or back, the next start brings your settings, saved keys, unsaved work and version history along. Between Chromium browsers and the window the files are copied, and the old folder stays as it was. To and from Firefox both run without a window for a moment and hand everything over inside this PC; only the shortcuts to recently opened files have to be made again, by opening those files once. Two things are looser after a move through Firefox, for files you opened yourself rather than through Claude: Firefox finds the version history of a `.fig` file by its name, as long as that is unchanged, but after any move from Firefox to the window or a Chromium browser it is not found (it stays stored), and earlier AI chats about them can be read but not continued. If something goes wrong, Emboss goes on where it was, and `data\logs\server.log` says why.
- If the browser with your data was removed and nothing else can read it, Emboss says so. Install that browser again to get the data back, or open Emboss once more to start without it; only you can do that, not Claude. The data then stays in its folder, but is not brought back by itself any more.

## Your work

- **Save** (Ctrl+S) puts a design in a file you choose. That file is yours; back it up like any other. A file Claude opened or saved is saved to that same file. If it changed, was deleted or is read-only, the app asks first.
- Recovery copies, version history and settings are kept in the profile folder that `data\browser.json` names, usually `data\window-profile`, apart from your normal browser. Don't delete it. `data\browser-copy.json` is a second copy of that file, in case it is damaged. Folders of browsers used before stay beside it as a backup and are never deleted or emptied by Emboss.
- Claude can read and save files only in the folders listed under `designs` in `config.json`.

## What it connects to

Nothing in the app signs in anywhere by itself or reports anything. The window, or the browser used in its place, has a profile of its own (without a window, the same one). `lib\chromium.mjs` and `lib\firefox.mjs` turn off its sign-in, sync, reports and updates of its parts, and `lib\private-hosts.mjs` sends its requests to the browser makers' service addresses nowhere. Your normal browser and Windows are not changed.

- Emboss's own window has no part that asks a browser maker for anything. It does not check for dangerous sites, but it shows no other site either: links open in your browser. It is only as new as the last build, so a newer Electron has to be built in now and then.
- In a browser one thing stays on, because it protects you: Safe Browsing, the browser's warning about dangerous sites. Firefox fetches its list from `safebrowsing.googleapis.com`, Chrome a key from `www.gstatic.com`. Neither is told anything about your designs.
- Measured on 2026-12-24 and 25 with a window left alone: Chrome 159 and Firefox 149 connect only to the Safe Browsing address above. Brave also asks `static.ads.brave.com`, which Emboss blocks. Opera and Vivaldi were not measured. What you turn on yourself, such as font downloads or an AI provider, still connects.
- When you host or join a board, the page connects to an introduction service (`broker.hivemq.com` or `broker.emqx.io`), asks `stun.l.google.com` or `stun.cloudflare.com` for its own internet address, and then connects to the other people's PCs. The window lets these through; nothing in it contacts them earlier.
- No browser has a setting that promises this. An update of it can bring new connections or rename the parts that are turned off, so measure again after a big one.
- The window does not use a proxy set in Windows. On a network that needs one, font downloads and AI providers do not work.

## When it stops

Nothing starts with Windows. A small helper runs in the background while the app is open or Claude works in it. It ends about 20 seconds after you close the window, but waits for a save to finish, and for 10 minutes after Claude last did something.

## If something is wrong

- The app shows a message that says what happened. More is in `data\logs\server.log`.
- "Not a complete Emboss invitation": part of the link is missing, or it comes from another version. Copy it again, or paste it in Emboss.
- "Another program is using port 1490": close that program. Changing `appPort` in `config.json` also works, but the app then starts with empty settings, recovery copies and version history, because browsers keep those per address. Your saved files are not affected.

## What is in this folder

`config.json` says where the code is and which ports are used. `window\` is the program that shows Emboss, with the licences of Electron and Chromium in it. `data\` holds the built versions, the window's profile and a private key that only this Windows account can read; never share it. The app is reachable from this PC only.

Who can use Claude's connection to your files:

- Only a window opened with the icon, a link, or by Claude, and the editor without a window, get the key. The launcher reads it from `data\` and gives the window a code that works once. Opening `http://127.0.0.1:1490` in a normal browser shows the editor, but without Claude and without your files.
- Another Windows account on this PC cannot get the key through the port. Programs you run under your own account can read your files anyway, and the key too.
- If the helper is ended by force while a window is open, a program of another account could take its port. Emboss's own window, the launcher and Claude's connector therefore have the helper prove itself before each request, and they never send the pass itself: they sign each request, and that signature is worth nothing for another request or after the helper's next start. Such a program sees only the question who is there. The window goes on by itself once the helper is back.
- What stays: such a program can keep the port, and Emboss cannot go on until it ends. When Emboss runs in Chrome, Brave or Firefox instead of its own window, the browser cannot check who answers and would send its pass; close it if the helper was ended by force. A window or a Claude session from before this update works the old way until it is closed. After going back to an older build (`build.mjs --back`), close the window and open it again.

Tests: `node --test test/*.test.mjs`.
