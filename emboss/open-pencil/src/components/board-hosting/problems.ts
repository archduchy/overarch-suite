import type { MessagesOf } from '@open-pencil/vue/i18n'

import type { JoinProblem } from '@/app/collab/hosting/join'

/** Why a text leads to no board to join, in a sentence. */
export function problemText(
  messages: MessagesOf<'collaboration/hosting'>,
  problem: JoinProblem
): string {
  const texts: Record<JoinProblem, string> = {
    none: messages.linkMissing,
    damaged: messages.linkDamaged,
    newer: messages.linkNewer,
    older: messages.linkOlder,
    own: messages.linkOwn
  }
  return texts[problem]
}
