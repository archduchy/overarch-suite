import { computed } from 'vue'

import type { SharedStyleKind } from '@open-pencil/scene-graph'
import { MIXED } from '@open-pencil/vue/controls/node-props'
import { useSharedStyleBinding } from '@open-pencil/vue/controls/shared-style'

/**
 * Whether selected layers take this paint from a style, differing ones included: the panel then
 * shows the style, and the paints are edited only once it is detached. A style the file no longer
 * holds has nothing to show in their place, so its layer's paints stay listed.
 */
export function useAppliedStyle(kind: SharedStyleKind) {
  const { active, styleId, styles } = useSharedStyleBinding(kind)
  return {
    styled: computed(
      () =>
        active.value &&
        (styleId.value === MIXED || styles.value.some((style) => style.id === styleId.value))
    )
  }
}
