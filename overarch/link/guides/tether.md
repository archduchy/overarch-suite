# Tether: this PC on the owner's phone

The owner watches and controls this PC from their phone's browser, at home on their own Wi-Fi. It is their remote view.

**Not for:** controlling the PC from a session, sending the phone a picture, a question or a notice, or anything away from home.
From a session you can **see how it stands (`status`), open its window and close it**. Nothing more: a session never starts or stops its server.

## How to call
- `read_app` {"app": "tether", "tool": "status"}. Command line: `python <Overarch>/link/cli.py run tether status`.
- The `overarch` connector's `open_app` and `close_app` with {"app": "tether"}. The command line can't open or close apps.

## Five examples
1. Is it on, is a phone using this PC right now: `status` {}. It says whether Tether runs, whether its server is on and on which port, and how
   many devices are connected to it.
2. Is this the right app: `use_for` {"find": "phone"}
3. Is it installed and whole: `health` {"app": "tether"}
4. The owner asks for the window: `open_app` {"app": "tether"}. While Roblox Studio is open this is refused; only when they want
   to see it now: {"app": "tether", "even_over_studio": true}.
5. The owner asks you to close the window: `close_app` {"app": "tether"}

## Know before you call
- `status` looks only at the list of programs and the open connections of this PC. "Connected" counts devices with an open connection, not
  sign-ins: a phone whose screen is off may be missing, and one that only shows the sign-in page counts. What Windows doesn't
  show it answers with "can't be told from here".
- It never says which phone, and never shows an address, PIN or key.
- Opening turns nothing on. The owner presses **Turn on** (unless they set Start with Windows).
- **Closing is not turning off.** `close_app` does what the X does: by default Tether goes to the icon beside the clock, and a
  server that is on stays on with its phones connected, even if the answer says "closed". Ask `status` before you tell the owner it is off.
- Don't open or close it on your own: a phone may be using the PC right now.

## Only in the window
- **Turn on** and **Turn off**, the QR code and PIN, copying the address, whether phones may only watch.
- Disconnecting one phone or all, signing out all phones, the names of the phones, the steps for an iPhone's certificate.
- Settings (port, Start with Windows and so on), and **Quit** on the icon beside the clock, which ends everything.
- Never ask for, read or repeat the PIN or QR key.

## Common errors
- "Roblox Studio is open, and Tether's window would come up over it": leave it, or ask the owner.
- "running without a window, so a second copy was not started": it is probably beside the clock (read from the code, not
  tried). The owner clicks that icon. Don't end it in Task Manager: that cuts a connected phone off.
- In Tether's window, "started from inside another app": the owner quits it and double-clicks the Tether shortcut in
  `{folder:tether}`.

## Sending the owner something
Use another way: say it in chat. Files the phone uploads land in `Downloads/PhoneRemote`; read them only when the owner
says they sent something.
