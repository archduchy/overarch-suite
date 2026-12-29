<script setup lang="ts">
/* oxlint-disable @open-pencil/vue/no-raw-svg-in-templates -- arrows between layers, not icons */
import { tv } from 'tailwind-variants'
import { computed, useId } from 'vue'

import { canInteract, resolveEditorProfile } from '@open-pencil/core'
import type { ViewportTransform } from '@open-pencil/core/geometry'
import {
  connectionEnds,
  connectionPath,
  connectionTargetAt,
  sideMiddle
} from '@open-pencil/core/prototype'
import type { SceneNode } from '@open-pencil/scene-graph'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'
import { pageFlows, pageLinks, type ActionPath } from '@open-pencil/scene-graph/prototype'
import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { openInteraction } from '@/app/editor/prototype/open'
import canvasTheme from '@/theme/prototype/canvas'

import { useConnectionDrag } from './useConnectionDrag'

/**
 * The page's prototype over the canvas, while the Prototype tab shows: an arrow for each link,
 * which a click opens and a drag moves, a handle on the selected layers' edge that is dragged onto
 * a frame to link to it, and the flows' starts.
 */
const { canvasEl, drawn = null } = defineProps<{
  canvasEl: HTMLCanvasElement | null
  /** The pan and zoom of the canvas's last drawn frame, which this follows as comment pins do. */
  drawn?: ViewportTransform | null
}>()

const store = useEditorStore()
const messages = useMessages('prototype')
const ui = tv(canvasTheme)()
const arrowHead = useId()
const open = openInteraction(store)

const placement = computed<ViewportTransform>(() => drawn ?? store.state)
const edits = computed(() => resolveEditorProfile(store.state).edits)

/** A layer's box in this layer, which panning moves as a whole. */
function boxOf(node: SceneNode): Rect {
  const { zoom } = placement.value
  const { x, y, width, height } = store.graph.getAbsoluteBounds(node.id)
  return { x: x * zoom, y: y * zoom, width: width * zoom, height: height * zoom }
}
const px = (box: Rect) => ({
  left: `${box.x}px`,
  top: `${box.y}px`,
  width: `${box.width}px`,
  height: `${box.height}px`
})
const pageId = computed(() => store.state.currentPageId)

function toCanvas(event: PointerEvent): Vector {
  const rect = canvasEl?.getBoundingClientRect()
  return store.screenToCanvas(event.clientX - (rect?.left ?? 0), event.clientY - (rect?.top ?? 0))
}

/** The end of a connection being dragged: on the layer it would go to, or loose at the pointer. */
function draggedPath(source: SceneNode, at: Vector): string {
  const box = boxOf(source)
  const target = connectionTargetAt(store.graph, pageId.value, source.id, at)
  if (target) {
    const { from, to } = connectionEnds(box, boxOf(target))
    return connectionPath(from, to)
  }
  const { zoom } = placement.value
  const loose = { x: at.x * zoom, y: at.y * zoom }
  const { from } = connectionEnds(box, { ...loose, width: 0, height: 0 })
  return connectionPath(from, loose)
}

interface Connection {
  key: string
  source: SceneNode
  interaction: number
  action: ActionPath
}
const connecting = useConnectionDrag<SceneNode>({
  toCanvas,
  onDrop(source, at) {
    const target = connectionTargetAt(store.graph, pageId.value, source.id, at)
    if (!target) return
    const index = store.graph.getNode(source.id)?.interactions.length ?? 0
    if (
      store.connectLayers(
        sources.value.map(({ id }) => id),
        target.id
      )
    )
      open.value = { nodeId: sources.value[0]?.id ?? source.id, index }
  }
})
const moving = useConnectionDrag<Connection>({
  toCanvas,
  onDrop({ source, interaction, action }, at) {
    if (!edits.value) return
    const target = connectionTargetAt(store.graph, pageId.value, source.id, at)
    if (target) store.retargetLink(source.id, interaction, action, target.id)
    else store.removeInteraction([source.id], interaction)
  },
  onClick: openConnection
})

/** Selects the layer a connection leaves and opens its interaction in the panel. */
function openConnection({ source, interaction }: Connection) {
  store.select([source.id])
  open.value = { nodeId: source.id, index: interaction }
}

const connections = computed(() => {
  void store.state.sceneVersion
  const { selectedIds } = store.state
  const chosen = (id: string) => selectedIds.size === 0 || selectedIds.has(id)
  const dragged = moving.drag.value
  return pageLinks(store.graph, pageId.value).flatMap(({ source, interaction, action, target }) => {
    if (!source.visible || !target.visible) return []
    const key = `${source.id}/${interaction}/${action.join('.')}`
    const { from, to } = connectionEnds(boxOf(source), boxOf(target))
    return {
      key,
      source,
      interaction,
      action,
      name: target.name,
      dimmed: !chosen(source.id) && !chosen(target.id),
      path:
        dragged?.at && dragged.item.key === key
          ? draggedPath(source, dragged.at)
          : connectionPath(from, to)
    }
  })
})

/** The selected layers a connection can be dragged from. */
const sources = computed(() => {
  void store.state.sceneVersion
  if (!edits.value) return []
  return [...store.state.selectedIds].flatMap((id) => {
    const node = store.graph.getNode(id)
    return node && node.visible && !node.locked && canInteract(node) ? [node] : []
  })
})
const handles = computed(() =>
  sources.value.map((node) => ({ node, at: sideMiddle(boxOf(node), 'right') }))
)
const newPath = computed(() => {
  const current = connecting.drag.value
  return current?.at ? draggedPath(current.item, current.at) : null
})
/** The box of the layer a drag would link to. */
const targetBox = computed(() => {
  const fresh = connecting.drag.value
  const moved = moving.drag.value
  const at = fresh?.at ?? moved?.at
  const source = fresh?.item ?? moved?.item.source
  if (!at || !source) return null
  const target = connectionTargetAt(store.graph, pageId.value, source.id, at)
  return target ? boxOf(target) : null
})

const FLOW_GAP = 8
const flows = computed(() => {
  void store.state.sceneVersion
  return pageFlows(store.graph, pageId.value).map((node) => {
    const { x, y } = boxOf(node)
    return { id: node.id, name: node.flowStart?.name ?? '', left: x - FLOW_GAP, top: y }
  })
})

// Scrolling and zooming keep working over connections, as over comment pins.
function forwardWheel(event: WheelEvent) {
  if (!canvasEl) return
  event.preventDefault()
  canvasEl.dispatchEvent(new WheelEvent('wheel', event))
}
</script>

<template>
  <div
    :class="ui.layer()"
    dir="ltr"
    data-canvas-overlay="prototype"
    data-test-id="prototype-connections"
    @wheel="forwardWheel"
  >
    <div
      :class="ui.content()"
      :style="{ transform: `translate(${placement.panX}px, ${placement.panY}px)` }"
    >
      <svg :class="ui.arrows()">
        <defs>
          <marker
            :id="arrowHead"
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="10"
            markerHeight="10"
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path d="M0 0 8 4 0 8z" :class="ui.head()" />
          </marker>
        </defs>
        <g
          v-for="connection in connections"
          :key="connection.key"
          role="button"
          tabindex="0"
          :class="ui.arrow()"
          :aria-label="messages.connection({ name: connection.name })"
          :data-dimmed="connection.dimmed || undefined"
          data-test-id="prototype-connection"
          @keydown.enter.stop.prevent="openConnection(connection)"
        >
          <path :d="connection.path" :class="ui.line()" :marker-end="`url(#${arrowHead})`" />
          <path
            :d="connection.path"
            :class="ui.grip()"
            @pointerdown.stop="moving.start($event, connection)"
            @pointermove="moving.move"
            @pointerup="moving.end"
            @pointercancel="moving.cancel"
          />
        </g>
        <path v-if="newPath" :d="newPath" :class="ui.line()" :marker-end="`url(#${arrowHead})`" />
      </svg>
      <div v-if="targetBox" :class="ui.target()" :style="px(targetBox)" />
      <button
        v-for="flow in flows"
        :key="flow.id"
        type="button"
        :class="ui.flow()"
        :style="{ left: `${flow.left}px`, top: `${flow.top}px` }"
        :aria-label="messages.playFlow({ name: flow.name })"
        data-test-id="prototype-flow"
        @pointerdown.stop
        @click.stop="store.presentPrototype(flow.id)"
      >
        <span :class="ui.flowName()">{{ flow.name }}</span>
        <icon-lucide-play :class="ui.flowIcon()" />
      </button>
      <button
        v-for="handle in handles"
        :key="handle.node.id"
        type="button"
        :class="ui.handle()"
        :style="{ left: `${handle.at.x}px`, top: `${handle.at.y}px` }"
        :aria-label="messages.connectionHandle"
        data-test-id="prototype-handle"
        @pointerdown.stop="connecting.start($event, handle.node)"
        @pointermove="connecting.move"
        @pointerup="connecting.end"
        @pointercancel="connecting.cancel"
      />
    </div>
  </div>
</template>
