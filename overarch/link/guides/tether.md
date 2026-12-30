# Tether: this PC on the owner's phone

The owner watches and controls this PC from their phone's browser, at home on their own Wi-Fi. It is their remote view.

**Not for:** controlling the PC from a session, sending the phone a picture, a question or a notice, or anything away from home.
From a session it can **only be opened and closed**. There is no other tool, and a session never starts its server.

## How to call
The `overarch` connector's `open_app` and `close_app` with {"app": "tether"}. The command line can't open or close apps.

## Five examples
1. Is this the right app: `use_for` {"find": "phone"}
2. This guide: `guide` {"app": "tether"}
3. Is it installed and whole: `health` {"app": "tether"}
4. The owner asks for the window: `open_app` {"app": "tether"}. While Roblox Studio is open this is refused; only when they want
   to see it now: {"app": "tether", "even_over_studio": true}.
5. The owner asks you to close the window: `close_app` {"app": "tether"}

## Know before you call
- Opening turns nothing on. The owner presses **Turn on** (unless they set Start with Windows).
- **Closing is not turning off.** `close_app` does what the X does: by default Tether goes to the icon beside the clock, and a
  server that is on stays on with its phones connected, even if the answer says "closed". Never tell the owner it is off.
- Don't open or close it on your own: a phone may be using the PC right now.

## Only the owner, in the window
- Turn on and off, the QR code and PIN, disconnecting phones, Settings, and **Quit** (on the icon beside the clock), which
  ends everything.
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
