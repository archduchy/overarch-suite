<script setup lang="ts">
import { useElementSize, useEventListener, useFullscreen, useTimeoutFn } from '@vueuse/core'
import { noop } from 'es-toolkit/function'
import { tv } from 'tailwind-variants'
import {
  computed,
  onDeactivated,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch
} from 'vue'

import type { CanvasView, EditorState } from '@open-pencil/core'
import {
  pressedKeyCodes,
  PROTOTYPE_SIZINGS,
  type PrototypeHotspot,
  type PrototypeSizing
} from '@open-pencil/core/prototype'
import type { Rect, Vector } from '@open-pencil/scene-graph/primitives'
import { pageFlows } from '@open-pencil/scene-graph/prototype'
import { useCanvas } from '@open-pencil/vue/canvas/surface'
import { useMessages } from '@open-pencil/vue/i18n'
import { useOverlayOpen } from '@open-pencil/vue/lifecycle/overlays'

import { mayFollowLink, notePlayedBy } from '@/app/collab/hosting/boards'
import { useEditorStore } from '@/app/editor/active-store'
import { openExternalLink } from '@/app/shell/ui'
import IconButton from '@/components/ui/button/IconButton.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import viewTheme from '@/theme/prototype/view'

/**
 * A prototype being played, filling the window: its own canvas draws the screen on show, its
 * overlays, and the motion between them. Clicks and keys use it; Escape, or leaving full screen,
 * ends it.
 */
const store = useEditorStore()
const messages = useMessages('prototype')
const ui = tv(viewTheme)()
const root = useTemplateRef<HTMLElement>('root')
const canvasRef = useTemplateRef<HTMLCanvasElement>('canvas')

const status = computed(() => store.state.prototype)
const { width, height } = useElementSize(root)
const windowSize = computed(() => ({ width: width.value, height: height.value }))
watch(windowSize, (size) => size.width > 0 && size.height > 0 && store.fitPrototype(size), {
  immediate: true
})

const view: CanvasView = { id: 'present', scene: () => store.prototypeScene() }
/** The editor's state with this canvas's view; its pan and zoom go unused. */
const getRenderState = (): EditorState => ({ ...store.state, canvasView: view })
// The canvas sizes only itself: the editor's own viewport stays as it was.
const { toggleVideoAt } = useCanvas(canvasRef, store, {
  showRulers: false,
  getRenderState,
  onViewportResize: noop
})

/** Where the screen on show is in the window, asked for each time as the canvas draws it. */
const placement = () => store.prototypePlacement() ?? { x: 0, y: 0, scale: 1 }
/** Where the pointer is on the screen on show, from its top left corner. */
function onScreen(event: MouseEvent): Vector {
  const box = canvasRef.value?.getBoundingClientRect()
  const { x, y, scale } = placement()
  return {
    x: (event.clientX - (box?.left ?? 0) - x) / scale,
    y: (event.clientY - (box?.top ?? 0) - y) / scale
  }
}

const HINT_MS = 600
const hints = shallowRef<PrototypeHotspot[]>([])
const { start: hideHintsSoon } = useTimeoutFn(() => (hints.value = []), HINT_MS, {
  immediate: false
})
function hintStyle(rect: Rect) {
  const { x, y, scale } = placement()
  return {
    left: `${x + rect.x * scale}px`,
    top: `${y + rect.y * scale}px`,
    width: `${rect.width * scale}px`,
    height: `${rect.height * scale}px`
  }
}

/** The bar hides while the pointer rests, so it does not cover the design. */
const IDLE_MS = 2500
const idle = ref(false)
const { start: idleSoon } = useTimeoutFn(() => (idle.value = true), IDLE_MS)
function wake() {
  idle.value = false
  idleSoon()
}

const cursor = ref('default')
function onPointerMove(event: PointerEvent) {
  wake()
  const at = onScreen(event)
  store.prototypePointerMove(at)
  cursor.value = store.prototypeClickable(at) ? 'pointer' : 'default'
}
function onPointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  root.value?.focus()
  canvasRef.value?.setPointerCapture(event.pointerId)
  hints.value = []
  store.prototypePointerDown(onScreen(event))
}
function onPointerUp(event: PointerEvent) {
  if (event.button !== 0) return
  const at = onScreen(event)
  // A link over a video wins; a click that follows none plays or pauses the video under it.
  if (store.prototypePointerUp(at) !== 'missed' || toggleVideoAt(at)) return
  hints.value = store.prototypeHotspots()
  hideHintsSoon()
}
/** Pixels a wheel that counts lines moves for each. */
const LINE_PX = 16
function onWheel(event: WheelEvent) {
  const step = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_PX : 1
  const { scale } = placement()
  const by = { x: (event.deltaX * step) / scale, y: (event.deltaY * step) / scale }
  // Shift turns a wheel that only goes up and down sideways.
  const turned = event.shiftKey && by.x === 0 ? { x: by.y, y: 0 } : by
  if (store.scrollPrototype(onScreen(event), turned)) return
  // What scrolls nothing brings the rest of a device larger than the window into it.
  store.panPrototype({ x: -turned.x * scale, y: -turned.y * scale })
}

// The whole page fills the screen, so the bar's menus and tooltips, which open outside the view, show.
const { isFullscreen, enter, exit } = useFullscreen()
let wasFullscreen = false
onMounted(() => {
  // A browser may refuse full screen; the prototype then fills the window.
  enter().catch(noop)
  root.value?.focus()
})
watch(isFullscreen, (full) => {
  if (full) wasFullscreen = true
  else if (wasFullscreen) store.stopPrototype()
})
/** The person starts it over, or from another flow; it is theirs from then on. */
function restart(startId?: string) {
  notePlayedBy(store, 'person')
  store.restartPrototype(startId)
}
/** The prototype ends when another tab comes to the front, as a presented deck does. */
function leave() {
  if (isFullscreen.value) exit().catch(noop)
  if (store.state.prototype) store.stopPrototype()
  // Whoever played this one, the next is the person's unless a tool starts it.
  notePlayedBy(store, 'person')
}
onUnmounted(leave)
onDeactivated(leave)

onUnmounted(
  store.onEditorEvent('prototype:link-followed', (url, asked) => {
    if (mayFollowLink(store, asked)) void openExternalLink(url)
  })
)

/** The keys that do the same with a button of the bar in focus, as after a click on one. */
const EVERYWHERE: ReadonlySet<string> = new Set(['escape', 'r', 'z'])
/** Whether a key is meant for the bar, whose buttons and menu take their own. */
function forBar(event: KeyboardEvent): boolean {
  if (EVERYWHERE.has(event.key.toLowerCase())) return false
  return event
    .composedPath()
    .some((target) => target instanceof HTMLElement && target.dataset.testId === 'prototype-bar')
}
function run(event: KeyboardEvent): boolean {
  const codes = pressedKeyCodes(event)
  // The prototype's own keys come first, as in Figma.
  if (codes && store.prototypeKey(codes)) return true
  if (event.ctrlKey || event.metaKey || event.altKey) return false
  if (event.key === 'Escape') store.stopPrototype()
  else if (event.key.toLowerCase() === 'r') restart()
  else if (event.key.toLowerCase() === 'z') nextSizing()
  else if (event.key === 'ArrowRight') store.stepPrototype(1)
  else if (event.key === 'ArrowLeft') store.stepPrototype(-1)
  else return false
  return true
}
// The editor behind the prototype takes no keys while it plays, whichever listener hears first.
useOverlayOpen(true)
useEventListener(
  window,
  'keydown',
  (event: KeyboardEvent) => {
    if (forBar(event)) return
    // The bar's open menu closes on Escape first.
    if (event.target instanceof Element && event.target.closest('[role="listbox"]')) return
    if (!run(event)) return
    event.preventDefault()
    event.stopPropagation()
  },
  { capture: true }
)

const viewed = computed(() => {
  void store.state.sceneVersion
  void status.value
  return store.prototypeViewed()
})
const sizingLabels = computed<Record<PrototypeSizing, string>>(() => ({
  FIT: messages.value.sizingFit,
  FIT_WIDTH: messages.value.sizingFitWidth,
  FILL: messages.value.sizingFill,
  ACTUAL: messages.value.sizingActual
}))
/** The sizes to choose from; a device is fitted whole, not by its width alone. */
const sizings = computed(() =>
  PROTOTYPE_SIZINGS.filter((value) => value !== 'FIT_WIDTH' || viewed.value.device !== 'shown').map(
    (value) => ({ value, label: sizingLabels.value[value] })
  )
)
const sizing = computed({
  get: () => viewed.value.sizing,
  set: (next) => store.setPrototypeView({ sizing: next })
})
function nextSizing() {
  const index = sizings.value.findIndex(({ value }) => value === sizing.value)
  sizing.value = sizings.value[(index + 1) % sizings.value.length].value
}

const position = computed(() =>
  status.value ? status.value.screenIds.indexOf(status.value.screenId) : -1
)
const counter = computed(() =>
  status.value && position.value >= 0
    ? messages.value.frameNumber({
        number: String(position.value + 1),
        total: String(status.value.screenIds.length)
      })
    : ''
)
const flows = computed(() => {
  void store.state.sceneVersion
  return pageFlows(store.graph, store.state.currentPageId).map(({ id, flowStart }) => ({
    value: id,
    label: flowStart?.name ?? ''
  }))
})
const flow = computed({
  get: () => status.value?.startId ?? '',
  set: (id) => restart(id)
})
const startName = computed(() => {
  const start = status.value && store.graph.getNode(status.value.startId)
  return start?.name ?? ''
})
</script>

<template>
  <div
    ref="root"
    tabindex="-1"
    dir="ltr"
    role="application"
    :aria-label="messages.prototype"
    data-test-id="prototype-view"
    :class="ui.root()"
    @contextmenu.prevent
  >
    <canvas
      ref="canvas"
      :class="ui.canvas()"
      :style="{ cursor }"
      data-test-id="prototype-canvas"
      @pointermove="onPointerMove"
      @pointerdown="onPointerDown"
      @pointerup="onPointerUp"
      @pointerleave="store.prototypePointerLeave()"
      @pointercancel="store.prototypePointerLeave()"
      @wheel.prevent="onWheel"
    />
    <div
      v-for="hint in hints"
      :key="hint.id"
      :class="ui.hint()"
      :style="hintStyle(hint.rect)"
      data-test-id="prototype-hint"
    />
    <div
      :class="ui.bar()"
      :data-idle="idle || undefined"
      data-test-id="prototype-bar"
      @pointermove="wake"
    >
      <AppSelect
        v-if="flows.length > 0"
        v-model="flow"
        :class="ui.flows()"
        :label="messages.flow"
        :options="flows"
        :placeholder="startName"
      />
      <IconButton
        :label="messages.previous"
        :disabled="position <= 0"
        @click="store.stepPrototype(-1)"
      >
        <icon-lucide-chevron-left data-direction="reading" class="size-3.5" />
      </IconButton>
      <span :class="ui.count()" data-test-id="prototype-count">{{ counter }}</span>
      <IconButton
        :label="messages.next"
        :disabled="!status || position < 0 || position >= status.screenIds.length - 1"
        @click="store.stepPrototype(1)"
      >
        <icon-lucide-chevron-right data-direction="reading" class="size-3.5" />
      </IconButton>
      <AppSelect
        v-model="sizing"
        :class="ui.sizing()"
        :label="messages.sizing"
        :options="sizings"
        data-test-id="prototype-sizing"
      />
      <IconButton
        v-if="viewed.device !== 'none'"
        toggle
        :active="viewed.device === 'shown'"
        :label="messages.showDevice"
        data-test-id="prototype-device-toggle"
        @click="store.setPrototypeView({ hideDevice: viewed.device === 'shown' })"
      >
        <icon-lucide-smartphone class="size-3.5" />
      </IconButton>
      <IconButton :label="messages.restart" data-test-id="prototype-restart" @click="restart()">
        <icon-lucide-rotate-ccw class="size-3.5" />
      </IconButton>
      <IconButton
        :label="messages.leave"
        data-test-id="prototype-leave"
        @click="store.stopPrototype()"
      >
        <icon-lucide-x class="size-3.5" />
      </IconButton>
    </div>
  </div>
</template>
