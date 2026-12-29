// Links that invite to a board: what counts as one, and how one waits for the window. A link can
// only ever propose joining; the page asks the person. Kept in memory only and never logged.

/**
 * `emboss://join/1/<room, 16 bytes>#<secret, 32 bytes>.<SHA-256 of the host's key>`, in base64url
 * whose unused last bits are 0. `launcher/Launcher.cs` holds the same pattern.
 */
const JOIN_LINK =
  /^emboss:\/\/join\/1\/[A-Za-z0-9_-]{21}[AQgw]#[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/

export const BAD_LINK =
  'This is not a complete Emboss invitation, so nothing was opened. Ask for the link again, or ' +
  'make sure you both have the same version of Emboss.'

export const isJoinLink = (text) => typeof text === 'string' && JOIN_LINK.test(text)

const LINK_MS = 120_000

/** Holds the newest link until a window takes it, once, or until it is too old. */
export function createLinkBox(now = Date.now) {
  let link = null
  let until = 0
  const waiting = () => {
    if (now() >= until) link = null
    return link !== null
  }
  return {
    waiting,
    /** Whether it was a link; anything else changes nothing. */
    offer(text) {
      if (!isJoinLink(text)) return false
      link = text
      until = now() + LINK_MS
      return true
    },
    take() {
      const taken = waiting() ? link : null
      link = null
      return taken
    }
  }
}
