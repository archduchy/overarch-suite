<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed } from 'vue'

import type { Effect } from '@open-pencil/scene-graph'
import {
  annotationCategoryLabel,
  annotationPropertyValue,
  annotationTarget,
  findAnnotationCategory
} from '@open-pencil/scene-graph/annotations'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import { useAnnotationNames } from '@/app/editor/annotations/names'
import { useInspectedCSS } from '@/app/editor/inspect/css'
import {
  effectSummary,
  inspectedLayout,
  inspectedPaints,
  inspectedTokens,
  inspectedTypography
} from '@/app/editor/inspect/values'
import ZoomDropdown from '@/components/editor/ZoomDropdown.vue'
import { sceneNodeIcon } from '@/components/icons'
import AppCopyButton from '@/components/ui/button/AppCopyButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppPlaceholder from '@/components/ui/feedback/AppPlaceholder.vue'
import FillSwatch from '@/components/ui/paint/FillSwatch.vue'
import PanelHeader from '@/components/ui/panel/PanelHeader.vue'
import PanelSection from '@/components/ui/panel/PanelSection.vue'
import theme from '@/theme/inspect'

import BoxModel from './BoxModel.vue'
import InspectExport from './InspectExport.vue'
import InspectRow from './InspectRow.vue'

/**
 * The selected layer read rather than edited, as Figma's Dev Mode shows it. A viewer's Design tab
 * shows it too, `embedded`: without the way out of inspecting, and with nothing that edits.
 */
const { embedded = false } = defineProps<{ embedded?: boolean }>()
const store = useEditorStore()
const messages = useMessages('dev-mode')
const panels = useMessages('panels')
const names = useAnnotationNames()
const styles = tv(theme)()

const selectedCount = computed(() => store.state.selectedIds.size)
/** A fresh reading of the layer after every change, since layers change in place. */
const inspected = useSceneComputed(() => {
  const [id] = store.state.selectedIds
  const node = store.state.selectedIds.size === 1 && id ? store.graph.getNode(id) : undefined
  if (!node) return null
  const { graph } = store
  return {
    node,
    icon: sceneNodeIcon(node),
    layout: inspectedLayout(graph, node),
    typography: inspectedTypography(graph, node),
    paints: inspectedPaints(graph, node),
    effects: node.effects.filter((effect) => effect.visible),
    tokens: inspectedTokens(graph, node),
    notable: annotationTarget(graph, node.id)?.id === node.id,
    notes: node.annotations.map((note) => {
      const category = findAnnotationCategory(graph, note.categoryId)
      return {
        text: note.text,
        category:
          category &&
          (category.preset === null
            ? annotationCategoryLabel(category)
            : names.value.categories[category.preset]),
        properties: note.properties.map((property) => ({
          name: names.value.properties[property],
          value: annotationPropertyValue(graph, node, property) ?? '—'
        }))
      }
    })
  }
})
const nodeId = computed(() => inspected.value?.node.id ?? null)
const { css, failed } = useInspectedCSS(store, nodeId)

const effectNames = computed<Partial<Record<Effect['type'], string>>>(() => ({
  DROP_SHADOW: panels.value.dropShadow,
  INNER_SHADOW: panels.value.innerShadow,
  LAYER_BLUR: panels.value.layerBlur,
  BACKGROUND_BLUR: panels.value.backgroundBlur,
  FOREGROUND_BLUR: panels.value.foregroundBlur,
  NOISE: panels.value.noise,
  TEXTURE: panels.value.texture,
  GLASS: panels.value.glass,
  SHADER: panels.value.shader
}))

function openNote(index: number | null) {
  if (!embedded && nodeId.value !== null)
    store.openAnnotation({ kind: 'annotation', nodeId: nodeId.value, index })
}
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col" data-test-id="inspect-panel">
    <PanelHeader v-if="!embedded || inspected">
      <template #icon>
        <component :is="inspected.icon" v-if="inspected" class="size-3.5" aria-hidden="true" />
        <icon-lucide-code-xml v-else class="size-3.5" aria-hidden="true" />
      </template>
      <span role="heading" aria-level="2">{{ inspected?.node.name ?? messages.inspect }}</span>
      <template v-if="!embedded" #actions>
        <ZoomDropdown />
        <IconButton
          :label="messages.exitInspect"
          data-test-id="inspect-exit"
          @click="store.toggleInspect()"
        >
          <icon-lucide-x class="size-3.5" aria-hidden="true" />
        </IconButton>
      </template>
    </PanelHeader>

    <AppPlaceholder
      v-if="!inspected"
      :label="selectedCount > 1 ? messages.selectOneLayer : messages.selectLayer"
    />
    <div v-else class="flex-1 overflow-x-hidden overflow-y-auto pb-4">
      <PanelSection :label="messages.boxModel">
        <BoxModel :key="store.state.sceneVersion" :node="inspected.node" />
      </PanelSection>

      <PanelSection :label="messages.layout" data-test-id="inspect-layout">
        <InspectRow
          v-for="{ property, value } in inspected.layout"
          :key="property"
          :name="names.properties[property]"
          :value="value"
          :data-property="property"
        />
      </PanelSection>

      <PanelSection
        v-if="inspected.paints.length > 0"
        :label="messages.colors"
        data-test-id="inspect-colors"
      >
        <InspectRow
          v-for="{ key, list, paint, css: color, variable } in inspected.paints"
          :key="key"
          :name="names.properties[list]"
          :value="variable ?? color ?? messages.otherPaint"
          :copy="color"
        >
          <template #leading>
            <FillSwatch :fill="paint" class="size-4 shrink-0 rounded-sm" />
          </template>
        </InspectRow>
      </PanelSection>

      <PanelSection
        v-if="inspected.typography.length > 0"
        :label="messages.typography"
        data-test-id="inspect-typography"
      >
        <InspectRow
          v-for="{ property, value } in inspected.typography"
          :key="property"
          :name="names.properties[property]"
          :value="value"
          :data-property="property"
        />
      </PanelSection>

      <PanelSection
        v-if="inspected.effects.length > 0"
        :label="messages.effects"
        data-test-id="inspect-effects"
      >
        <InspectRow
          v-for="(effect, index) in inspected.effects"
          :key="index"
          :name="effectNames[effect.type] ?? effect.type"
          :value="effectSummary(effect)"
          :copy="effectSummary(effect) || null"
        />
      </PanelSection>

      <PanelSection
        v-if="inspected.notable && (!embedded || inspected.notes.length > 0)"
        :label="messages.annotations"
        :empty="inspected.notes.length === 0"
        data-test-id="inspect-annotations"
      >
        <template v-if="!embedded" #actions>
          <IconButton :label="messages.addAnnotation" @click="openNote(null)">
            <icon-lucide-plus class="size-3.5" aria-hidden="true" />
          </IconButton>
        </template>
        <component
          :is="embedded ? 'div' : 'button'"
          v-for="(note, index) in inspected.notes"
          :key="index"
          :type="embedded ? undefined : 'button'"
          :class="styles.note({ embedded })"
          @click="openNote(index)"
        >
          <span v-if="note.category" class="text-2xs text-muted">{{ note.category }}</span>
          <span v-if="note.text" class="whitespace-pre-wrap">{{ note.text }}</span>
          <span v-for="{ name, value } in note.properties" :key="name" class="flex gap-2">
            <span class="text-muted">{{ name }}</span>
            <span class="min-w-0 flex-1 truncate text-end">{{ value }}</span>
          </span>
        </component>
      </PanelSection>

      <PanelSection
        v-if="inspected.tokens.length > 0"
        :label="messages.stylesAndVariables"
        data-test-id="inspect-tokens"
      >
        <InspectRow
          v-for="{ id, kind, name } in inspected.tokens"
          :key="id"
          :name="kind === 'style' ? messages.style : messages.variable"
          :value="name"
        />
      </PanelSection>

      <PanelSection :label="messages.css">
        <template v-if="css" #actions>
          <AppCopyButton
            icon
            :value="css"
            :label="messages.copyCSS"
            :copied-label="messages.copied"
            data-test-id="inspect-copy-css"
          />
        </template>
        <p v-if="failed" class="text-xs text-error">{{ messages.cssFailed }}</p>
        <pre
          v-else
          dir="ltr"
          tabindex="0"
          :aria-label="messages.css"
          :class="styles.css()"
          data-test-id="inspect-css"
          >{{ css }}</pre>
      </PanelSection>

      <InspectExport :node-id="inspected.node.id" :name="inspected.node.name" />
    </div>
  </div>
</template>
