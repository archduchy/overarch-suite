# Hosting guide

One PC runs the app and keeps the boards: the host. Everybody else only needs a browser and a link. When the host's app is closed, the boards are closed for everybody, and everything is saved.

**Not tried yet:** nothing here has been used by a person on another PC or phone. Not tried at all: the home network switch with a second device, Docker, Tailscale, your own web address, Mac and Linux. Tried: everything on one Windows PC, with browsers on that same PC; and the internet tunnel (2026-12-27), with five browsers on that PC that went out to Cloudflare and back. Not tried over the tunnel: many hours, more than five people, Safari or Firefox.

## A. On this PC (the owner)

Start: double-click `Commons.pyw`. For a shortcut on the desktop, run this once in the app's folder:

```
python tools\make-shortcut.py
```

New boards work on this PC only. Under **Sharing** you choose who else can reach them.

| Choice | What it opens | How it ends |
|---|---|---|
| This PC only | Nothing. Always on. | – |
| Home network | Devices on the same Wi-Fi or cable can open your links. Not encrypted, so only in a network you trust. | Switch it off, or close the app. It comes back on with the next start until you switch it off. |
| Internet | Anybody with a link, from anywhere, through a free tunnel by Cloudflare. | Switch it off, or close the app. It never starts by itself. |
| Your own address | Nothing by itself. It is for an address of yours that already leads to this PC. | Press Remove, and end whatever leads the address here. |

In every case a person needs the link of a board. Whoever has a link can pass it on. In the Share window, **Make new links** stops the old links for new people, and **Lock everybody out** throws everybody out and stops all old links.

You are the host: what people put on your board is on your PC, and you are responsible for it. Give the link only to people you know. If somebody puts up something illegal or something that isn't theirs, delete it and send the person away. Older versions of a board stay on your PC, some of them for as long as the board is there. To remove something from those too, use **Delete everywhere, older versions too** in the bin of the board (see below). To remove everything, move the whole board to the bin and delete it there for good.

If you turn on "Internet", the connection runs through Cloudflare and Cloudflare's own terms apply. Quick tunnels are for trying things out. For a board that stays online, use your own Cloudflare tunnel.

Two more ways to be careful, in the same window:

- **Switch one link off** with the switch beside it. Nobody new can come in with it. People who have been on the board can still come back.
- **Password**: whoever opens a link is asked for it, and again after 3 days. Setting or changing one also asks the people who are on the board now. The app keeps no readable copy, so note it down yourself. Send it another way than the link.
- **Co-host**: somebody on a board whom you trust with its people. They can change what others may do there, send guests away and let back in whom a co-host sent away. They can't see or change links and passwords, delete the board, reach your other boards or make co-hosts. You can take it back at any time; new links end it as well.
- Hiding the buttons to save and copy only hides the buttons: who can see a board can always copy it somehow.

### Home network, step by step
1. Sharing > Home network > Switch on.
2. Windows may ask whether Node.js may use the network. Allow **private networks** only.
3. Boards > Share > copy a link (it starts with `http://192.168.…` or similar) and send it.

If the other device can't open it: both must be in the same network (guest Wi-Fi often keeps devices apart), and Windows must call your network "private" (Settings > Network & internet > your network).

### Internet, step by step
1. You need Cloudflare's free program `cloudflared` on this PC. No account is needed. The app looks for it in its own `tools` folder, in the usual install folder and in the PATH. Get it only from Cloudflare: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
2. Sharing > Internet > Switch on. After some seconds an address like `https://some-words.trycloudflare.com` appears.
3. Boards > Share > copy a link and send it.

Good to know: the address is new every time, so send new links every time. Everything passes through Cloudflare. Cloudflare means these quick tunnels for trying things out and promises nothing about them. Your router and firewall stay as they are.

Measured on 2026-12-27: the address came after 6 to 7 seconds, a board was ready in 1 to 2 seconds, a change reached the others in about 0.07 seconds, a picture of 6.8 MB went up in 1 second, and nobody was cut off in 2.5 quiet minutes. Without the right link or password nobody came in. After switching it off the address was dead within 6 seconds, also when the app was closed or killed.

## B. Somebody else hosts

They download Commons themselves from its page on GitHub (you can send them the link), and need Node.js 22.13 or newer (https://nodejs.org). Give them only your board file, never your app folder: `data` and `window-data` hold your boards and your host key.

### Windows
Double-click `start-host.cmd`. The first start fetches one small package (`ws`). The browser opens with the host's page. Keep the black window open; Ctrl+C in it stops the host.

The app's own window (`Commons.pyw`) is extra: it needs Python 3.10 and a window program, which is not in this folder. Everybody else uses `start-host.cmd` and their browser.

### Mac and Linux
```
cd commons
sh start-host.sh
```
Ctrl+C stops it.

### Choices for the start
Put them behind `start-host.cmd` or `sh start-host.sh`:

| | |
|---|---|
| `--port 4390` | another port |
| `--data /path/to/folder` | keep the boards somewhere else |
| `--no-open` | don't open a browser |
| `--listen 0.0.0.0` | open to every network this computer is in (for servers and Docker) |
| `--name boards.example.org` | a web address that leads here |

The start window shows the host's own address with `#host=` in it. **That address opens everything. Never pass it on.** Guests get the links from Share.

### Docker
In the app's folder:
```
docker build -t commons .
docker run -d --name commons --restart unless-stopped -p 127.0.0.1:4390:4390 -v commons-data:/data commons
docker logs commons
```
The last command shows the host's address; open it on the same computer. `127.0.0.1:` in front of the port keeps it on that computer; without it the whole network can reach it. The switches Home network and Internet do nothing useful inside Docker: use Tailscale or a web address of your own.

Stop and start: `docker stop commons`, `docker start commons`. `docker rm` keeps the boards; `docker volume rm commons-data` deletes them.

### Tailscale Funnel (a fixed internet address)
Tailscale has a free plan and needs an account. Funnel must be allowed once for the account; the command says where.
```
tailscale funnel --bg 4390
tailscale funnel status
```
The second command shows an address like `https://my-pc.my-net.ts.net`. In the app: Sharing > Your own address > paste it > Save. The links are now made with it.

To end it: `tailscale funnel reset`, then press Remove in the app.

### A server with a web address
Let a web server with https (Caddy, for example) pass everything on to `127.0.0.1:4390`, web sockets too, and keep the `Host` header as it is. For Caddy this is all:
```
boards.example.org {
    reverse_proxy 127.0.0.1:4390
}
```
Start the host with `--name boards.example.org --no-open`, or enter the address under Sharing.

## Joining somebody else's board inside the app

1. Open Commons. Press **Join a board…** on the page with your boards.
2. Paste the link your friend sent (`https://…/b/…#…`) and press **Join**. If asked, type your name, and the password if the board has one.
3. The board stays under **Boards you joined**. Click it to open it again. The button with the three dots has: open, copy the link, put in a new link, **Remove from the list**.

It works only while your friend has Commons open and shares the board. Shared over the internet, a board gets a new address each time the sharing is started: ask for the new link and paste it. Commons then asks whether the board has moved; say yes and you stay the same person there. Opening the link in a browser still works too.

The links are in `data/joined.json`. Whoever has that file can open those boards, so don't give it away.

## C. Backups
- Everything is in the folder `data` (Settings shows where). Close the app, then copy the whole folder. To go back, close the app and put the copy in its place.
- The folder also holds the host key (`host.json`). Keep copies private.
- One board: Boards > … > **Save as a file**. **Open a file…** makes a new board out of it, on any host.
- Older versions: Boards > … > **Older versions**. The app makes them by itself while people work and clears old ones away. **Keep this state** keeps the board as it is now under a name, and that one stays. From an older state you can go back, or open it as a new board and leave the present one alone.
- The app keeps one older version for each hour of change and one each time everybody has left, for 90 days, as long as they fit into 200 MB for one board. The newest ones, one a day for two weeks and those with a name always stay.
- Deleted boards stay in the Bin for 90 days. **Delete** in the Bin can't be undone, not from an older version either.
- **To remove a picture or a note completely** (somebody put it on the board by mistake, or asks you to): delete it on the board, open **Bin of this board**, press the trash can beside it and choose **Delete everywhere, older versions too**. It goes from the board, its bin, every older version, the list of who changed what, everybody's undo, and the picture file goes from the folder. A picture that something else on this board uses too stays for that one; the question says so first. Only the host can do this, and it can't be undone. **Read the question before you press the button:** somebody who may edit can change another person's note into something bad, so that you delete it. The question then says that an older state shows something else, and whose it was. In that case open the older version as a board of its own first.
- **To remove a person's name:** People > … beside the person > **Erase this person's name**. It becomes "Guest" everywhere on this board, in older versions too. What they wrote stays. They are asked for a new name.
- Neither of the two reaches: other boards, also those made as a copy of this one or from a template (do it there as well), boards saved as a file, your own copies of `data`, and what others have saved or still have open, or what their browser keeps for a while of pictures it has shown. A name somebody simply wrote into a text stays: change that text by hand. A name they had before the present one isn't looked for. Things already taken out of the bin with **Delete from the bin** can't be chosen any more, and older versions may still hold them until those are cleared away.
- Before it starts, Commons checks that every file of the board can be read and changed. If not, nothing happens and it says so.
- If the host is stopped in the middle of it, the next start finishes the work before the board opens.
- Folders and your own templates are in `data` too (`home.json`, `templates`), so a copy of `data` holds them.
- Docker: `docker stop commons`, then `docker cp commons:/data ./commons-backup`, then `docker start commons`.

## D. Updates
1. Close the app and copy `data`.
2. Put the new files over the old ones. Leave `data` and `window-data` alone.
3. If you use Node without the app's window, run `npm ci --omit=dev` in the folder.
4. Start again. People on a board reload the page once.

Docker: `docker build -t commons .`, `docker rm -f commons`, then the `docker run` line from above. The boards stay in `commons-data`.

## E. When something is wrong
- **"The host does not answer"**: the host's app is closed, or that PC sleeps. The page tries again by itself. A sleeping PC can't host.
- **"This address is not known here yet"**: enter the address under Sharing > Your own address.
- **"Already running somewhere else"**: only one host may use a board folder. Close the other one.
- **"This page is locked"**: the browser has an old key. Open the app again, or use the address from the start window.
- The host's log is `data/host.log`, the window's is `window-data/app.log`.
