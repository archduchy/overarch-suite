import { pick } from 'es-toolkit'
import { computed } from 'vue'

import type { AnnotationNames } from '@open-pencil/core/canvas'
import { ANNOTATION_PROPERTIES } from '@open-pencil/scene-graph/annotations'
import { useMessages } from '@open-pencil/vue/i18n'

/** What the interface calls the properties a note can pin and the preset categories. */
export function useAnnotationNames() {
  const messages = useMessages('dev-mode')
  return computed<AnnotationNames>(() => ({
    properties: pick(messages.value, ANNOTATION_PROPERTIES),
    categories: {
      ACCESSIBILITY: messages.value.categoryAccessibility,
      BEHAVIOR: messages.value.categoryBehavior,
      CONTENT: messages.value.categoryContent,
      DEVELOPMENT: messages.value.categoryDevelopment,
      INTERACTION: messages.value.categoryInteraction
    }
  }))
}
