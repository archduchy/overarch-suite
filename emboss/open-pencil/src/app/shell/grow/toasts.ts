import { useMutationObserver, type MaybeComputedElementRef } from '@vueuse/core'

import { animationsEnabled } from '@/app/shell/motion'

import { pictureOf } from './picture'

/** A toast taken out of `list` closes back into its edge, as a picture nothing can press. */
export function useClosingToasts(list: MaybeComputedElementRef): void {
  const pictures = new WeakSet<Node>()
  useMutationObserver(
    list,
    (records) => {
      if (!animationsEnabled.value || document.hidden) return
      for (const { target, removedNodes, nextSibling } of records) {
        if (!(target instanceof Element)) continue
        for (const node of removedNodes) {
          if (!(node instanceof HTMLElement) || node.isConnected || pictures.has(node)) continue
          pictures.add(node)
          pictureOf(node, target, nextSibling).leave(node, 'chrome-toast-out')
        }
      }
    },
    { childList: true }
  )
}
