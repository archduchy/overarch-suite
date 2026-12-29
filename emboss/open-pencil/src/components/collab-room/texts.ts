import type { GuestEnd, GuestState } from '@open-pencil/collab/hosting'
import type { MessagesOf } from '@open-pencil/vue/i18n'

type HostingMessages = MessagesOf<'collaboration/hosting'>

/** Why a visit to a board is over, in a sentence. */
export function endText(messages: HostingMessages, reason: GuestEnd): string {
  const texts: Record<GuestEnd, string> = {
    declined: messages.endDeclined,
    removed: messages.endRemoved,
    ended: messages.endEnded,
    replaced: messages.endReplaced,
    version: messages.endVersion,
    full: messages.endFull,
    'no-connection': messages.endNoConnection,
    limits: messages.endLimits,
    'too-large': messages.endTooLarge,
    left: messages.endLeft
  }
  return texts[reason]
}

/** How far joining a board has got: a heading and what is awaited. */
export function joiningText(
  messages: HostingMessages,
  state: GuestState,
  name: string
): { title: string; description: string } {
  switch (state.phase) {
    case 'reaching':
      return { title: messages.reachingTitle, description: messages.reachingDescription }
    case 'unreachable':
      return { title: messages.unreachableTitle, description: messages.unreachableDescription }
    case 'waiting-for-host':
      return {
        title: messages.waitingForHostTitle,
        description: messages.waitingForHostDescription
      }
    case 'at-the-door':
      return {
        title: messages.atTheDoorTitle,
        description: messages.atTheDoorDescription({ name })
      }
    case 'over':
      return { title: messages.endedTitle, description: endText(messages, state.reason) }
    default:
      return { title: messages.foundTitle, description: messages.foundDescription }
  }
}
