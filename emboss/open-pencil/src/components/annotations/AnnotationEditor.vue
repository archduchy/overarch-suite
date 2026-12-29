<script setup lang="ts">
import { PopoverContent, PopoverPortal } from 'reka-ui'
import { computed } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import type { AnnotationHits } from '@open-pencil/core/canvas'
import { worldToScreen, type ViewportTransform } from '@open-pencil/core/geometry'
import { measurementLine } from '@open-pencil/scene-graph/annotations'
import { getAxisAlignedWorldBounds } from '@open-pencil/scene-graph/coordinate'
import type { Rect } from '@open-pencil/scene-graph/primitives'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { useEditorStore } from '@/app/editor/active-store'
import AppPopoverRoot from '@/components/ui/overlay/AppPopoverRoot.vue'
import { usePopoverUI } from '@/components/ui/overlay/popover'

import AnnotationForm from './AnnotationForm.vue'
import MeasurementForm from './MeasurementForm.vue'

/** The editor of the note or measurement that is open, beside where the canvas draws it. */
const { canvas, view, hits } = defineProps<{
  canvas: HTMLElement | null
  view: ViewportTransform
  /** What the canvas last drew. */
  hits: () => AnnotationHits
}>()

const store = useEditorStore()
const messages = useMessages('dev-mode')
const ui = usePopoverUI({ content: 'flex w-60 max-w-[calc(100vw-1rem)] flex-col gap-2 p-2' })

/** The open note or measurement while its layer still holds it. */
const target = useSceneComputed(() => {
  const { open } = store.state.annotations
  if (!open) return null
  if (open.kind === 'measurement') {
    const measurement = store.getMeasurement(open.id)
    const pageId = store.state.currentPageId
    const line = measurement && measurementLine(store.graph, pageId, measurement)
    return line ? { ...open, key: open.id, line } : null
  }
  const node = store.graph.getNode(open.nodeId)
  if (!node || (open.index !== null && !(open.index in node.annotations))) return null
  return { ...open, key: `${open.nodeId}:${open.index ?? 'new'}`, node }
})

const disabled = useSceneComputed(() => {
  if (!resolveEditorProfile(store.state).edits) return true
  const open = target.value
  if (open?.kind !== 'annotation') return false
  return store.graph.closest(open.nodeId, (layer) => layer.locked) !== undefined
})

/** Where the target is on the canvas's screen: its card or value, or the layer of a new note. */
function targetRect(): Rect {
  const open = target.value
  if (!open) return { x: 0, y: 0, width: 0, height: 0 }
  const drawn = hits().find(({ ref }) =>
    ref.kind === 'measurement'
      ? open.kind === 'measurement' && ref.id === open.id
      : open.kind === 'annotation' && ref.nodeId === open.nodeId && ref.index === open.index
  )
  if (drawn) return drawn.rect
  if (open.kind === 'measurement') {
    const { axis, from, to, cross } = open.line
    const middle = (from + to) / 2
    const at = axis === 'x' ? { x: middle, y: cross } : { x: cross, y: middle }
    return { ...worldToScreen(view, at), width: 0, height: 0 }
  }
  const bounds = getAxisAlignedWorldBounds(open.node, store.graph)
  return {
    ...worldToScreen(view, bounds),
    width: bounds.width * view.zoom,
    height: bounds.height * view.zoom
  }
}

const reference = computed(() => {
  const element = canvas
  // A pan or zoom makes another reference, so the popover is placed again.
  const { panX, panY, zoom } = view
  if (!target.value || !element) return null
  return {
    view: `${panX},${panY},${zoom}`,
    getBoundingClientRect() {
      const bounds = element.getBoundingClientRect()
      const rect = targetRect()
      return new DOMRect(bounds.left + rect.x, bounds.top + rect.y, rect.width, rect.height)
    }
  }
})

const label = computed(() => {
  const open = target.value
  if (open?.kind === 'measurement') return messages.value.measurement
  return open?.index === null ? messages.value.addAnnotation : messages.value.editAnnotation
})

/** Its text takes the keyboard rather than the category before it, so a new note is just typed. */
function focusText(event: Event) {
  if (!(event.target instanceof HTMLElement)) return
  const text = event.target.querySelector<HTMLElement>('textarea, input')
  if (!text) return
  event.preventDefault()
  text.focus()
}

function close() {
  store.openAnnotation(null)
}
</script>

<template>
  <AppPopoverRoot :open="!!reference" @update:open="(open) => !open && close()">
    <PopoverPortal>
      <PopoverContent
        v-if="reference && target"
        :key="target.key"
        :reference="reference"
        side="bottom"
        align="start"
        :side-offset="6"
        :collision-padding="8"
        :aria-label="label"
        :class="ui.content"
        data-test-id="annotation-editor"
        @open-auto-focus="focusText"
        @focus-outside.prevent
        @close-auto-focus.prevent
      >
        <MeasurementForm
          v-if="target.kind === 'measurement'"
          :id="target.id"
          :distance="String(Math.round(target.line.distance * 100) / 100)"
          :disabled="disabled"
          @close="close"
        />
        <AnnotationForm
          v-else
          :node-id="target.nodeId"
          :index="target.index"
          :disabled="disabled"
          @close="close"
        />
      </PopoverContent>
    </PopoverPortal>
  </AppPopoverRoot>
</template>
