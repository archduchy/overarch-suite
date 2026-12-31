import * as v from 'valibot'

import { SECOND_MS, sleep } from '@open-pencil/std/timing'

import { localAppHeaders, onWaiting } from '@/app/automation/mcp/local-app'

import { proposeClickedLink } from './join'

/** Where the local app's launcher hands over a link that was clicked outside the app. */
const LINK_PATH = '/__openpencil/app/link'
const linkSchema = v.object({ link: v.nullable(v.string()) })

/** The clicked link, or null. Taking it removes it from the launcher, for this window alone. */
export async function takeClickedLink(fetcher: typeof fetch = fetch): Promise<string | null> {
  try {
    const response = await fetcher(LINK_PATH, {
      method: 'POST',
      headers: localAppHeaders(),
      body: '{}'
    })
    return response.ok ? v.parse(linkSchema, await response.json()).link : null
  } catch (error) {
    console.warn('[Join link] The launcher could not be asked for a clicked link:', error)
    return null
  }
}

/**
 * Asks whether to join the board of a clicked link, when one waits: the link only proposes. A
 * window in the back lets the one in front go first.
 */
export async function offerClickedLink(
  take: () => Promise<string | null> = takeClickedLink
): Promise<void> {
  if (document.visibilityState === 'hidden') await sleep(SECOND_MS)
  const link = await take()
  if (link !== null) proposeClickedLink(link)
}

/** Offers the link that opened this window, then each one clicked later; returns what stops it. */
export function followClickedLinks(): () => void {
  void offerClickedLink()
  return onWaiting('join-link', () => void offerClickedLink())
}
