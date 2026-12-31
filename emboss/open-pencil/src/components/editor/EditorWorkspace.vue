<script setup lang="ts">
import { useElementSize } from '@vueuse/core'
import { clamp } from 'es-toolkit'
import { SplitterGroup, SplitterPanel, SplitterResizeHandle } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed, ref, useTemplateRef, watch } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { formatShortcut } from '@open-pencil/vue/editor/commands'
import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'
import { useMessages } from '@open-pencil/vue/i18n'

import { floatingChatOpen, propertiesTab } from '@/app/ai/chat/panel'
import { cleanCopyQuestion } from '@/app/document/clean-copy'
import { provideTabEditorStore } from '@/app/editor/active-store'
import { pictureMode } from '@/app/editor/picture-mode/state'
import { useRemovalDialog } from '@/app/editor/picture/background/dialog'
import { pictureState } from '@/app/editor/picture/state'
import { appRuntimeConfig } from '@/app/runtime/config'
import { interfaceScaleFactor } from '@/app/shell/interface-scale'
import {
  defaultEditorLayout,
  loadEditorLayout,
  saveEditorLayout,
  sidebarLimits,
  type SavedEditorLayout
} from '@/app/shell/layout-storage'
import { lazyComponent, onceNeeded } from '@/app/shell/lazy-component'
import { appMenuShortcut } from '@/app/shell/menu/shortcut'
import { remToPx } from '@/app/shell/root-font-size'
import type { Tab } from '@/app/tabs'
import CanvasSplitRoot from '@/components/canvas/CanvasSplitRoot.vue'
import FloatingChat from '@/components/chat/FloatingChat.vue'
import CollabPanel from '@/components/collab-panel/CollabPanel.vue'
import ActiveRoomOverlay from '@/components/collab-room/ActiveRoomOverlay.vue'
import { useBoardTab } from '@/components/collab-room/useBoardTab'
import CommentDeleteDialog from '@/components/comments/CommentDeleteDialog.vue'
import EditorCanvas from '@/components/EditorCanvas.vue'
import FontStatusBanner from '@/components/font-status/FontStatusBanner.vue'
import LayersPanel from '@/components/LayersPanel.vue'
import LibraryStatusBanner from '@/components/library-status/LibraryStatusBanner.vue'
import MobileDrawer from '@/components/MobileDrawer.vue'
import MobileHud from '@/components/MobileHud/MobileHud.vue'
import MotionTimeline from '@/components/motion/timeline/MotionTimeline.vue'
import PropertiesPanel from '@/components/PropertiesPanel.vue'
import PrototypePlayButton from '@/components/prototype/PlayButton.vue'
import PrototypeView from '@/components/prototype/PrototypeView.vue'
import PathAdjustmentPanel from '@/components/selection/PathAdjustmentPanel.vue'
import PresentButton from '@/components/slides/present/PresentButton.vue'
import PresentView from '@/components/slides/present/PresentView.vue'
import SlideNotes from '@/components/slides/SlideNotes.vue'
import StatusesDialog from '@/components/statuses/StatusesDialog.vue'
import EditorToolbar from '@/components/toolbar/EditorToolbar.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import VariablesDialog from '@/components/variables/VariablesDialog.vue'
import VersionHistoryBanner from '@/components/versions/VersionHistoryBanner.vue'
import splitterTheme from '@/theme/splitter'

import WorkspacePill from './WorkspacePill.vue'

const showChrome = appRuntimeConfig.showChrome
/**
 * The document tab this workspace edits. WorkspaceView keys the workspace by tab, so the tab and
 * its store are fixed for its lifetime, and its editor UI stays bound to that document rather
 * than following the active tab to the next document when this one closes.
 */
const { tab } = defineProps<{ tab: Tab }>()
const store = tab.store
provideTabEditorStore(store)
const pictures = pictureState(store)
const RemoveBackgroundDialog = lazyComponent(
  () => import('@/components/picture/RemoveBackgroundDialog.vue')
)
const removalShown = useRemovalDialog(store)
const CropPictureDialog = lazyComponent(() => import('@/components/picture/CropPictureDialog.vue'))
const cropNeeded = onceNeeded(() => pictures.cropping !== null)
const picture = pictureMode(store)
const PictureModeBars = lazyComponent(() => import('@/components/picture-mode/PictureModeBars.vue'))
const NewPictureDialog = lazyComponent(
  () => import('@/components/picture-mode/NewPictureDialog.vue')
)
const newPictureNeeded = onceNeeded(() => picture.creating)
const PictureModeQuestion = lazyComponent(
  () => import('@/components/picture-mode/PictureModeQuestion.vue')
)
const questionNeeded = onceNeeded(() => picture.question !== null)
const CleanCopyDialog = lazyComponent(() => import('@/components/document/CleanCopyDialog.vue'))
const cleanCopyNeeded = onceNeeded(() => cleanCopyQuestion.value !== null)
const { isMobile } = useViewportKind()
/** Whether the AI chat floats over the canvas while the panels are hidden; Toggle AI chat opens it too. */
const floatingChat = floatingChatOpen(store)
const interfaceScale = computed(interfaceScaleFactor)
const workspace = useTemplateRef('workspace')
const { width: workspaceWidth } = useElementSize(() => {
  const element: unknown = workspace.value?.$el
  return element instanceof HTMLElement ? element : null
})
const sidebarBounds = computed(() =>
  sidebarLimits(workspaceWidth.value, remToPx(1), interfaceScale.value)
)
const sidebarMinimum = computed(() => sidebarBounds.value.min)
const sidebarMaximum = computed(() => sidebarBounds.value.max)
// Constraints may temporarily widen either sidebar without changing the user's preference. A
// sidebar never resized follows the default for the interface size.
const savedLayout = ref(loadEditorLayout())
const defaultLayout = computed(defaultEditorLayout)
const leftSize = computed(() =>
  clamp(savedLayout.value[0] ?? defaultLayout.value[0], sidebarMinimum.value, sidebarMaximum.value)
)
const rightSize = computed(() =>
  clamp(savedLayout.value[1] ?? defaultLayout.value[2], sidebarMinimum.value, sidebarMaximum.value)
)
// The splitter takes a panel's default size only as it mounts, and afterwards only keeps it
// within its limits; a preference or limit that changes later is applied here.
const leftPanel = useTemplateRef('leftPanel')
const rightPanel = useTemplateRef('rightPanel')
watch(leftSize, (size) => leftPanel.value?.resize(size))
watch(rightSize, (size) => rightPanel.value?.resize(size))
let displayedLayout: number[] = []
let resizing: { sidebar: 0 | 2; startSize: number } | undefined
/** How far apart two sizes, in percent, still count as one; the splitter rounds sizes finer. */
const LAYOUT_TOLERANCE = 1e-6
function beginResize(sidebar: 0 | 2) {
  const startSize = displayedLayout[sidebar]
  if (startSize !== undefined) resizing = { sidebar, startSize }
}
function finishResize() {
  const interaction = resizing
  resizing = undefined
  if (!interaction) return
  const size = displayedLayout[interaction.sidebar]
  if (size === undefined || Math.abs(size - interaction.startSize) < LAYOUT_TOLERANCE) return
  // Only the resized sidebar is saved: the other keeps its own preference, not a width its
  // limits or the interface size gave it for now.
  const layout: SavedEditorLayout = [...savedLayout.value]
  layout[interaction.sidebar === 0 ? 0 : 1] = size
  savedLayout.value = layout
  saveEditorLayout(layout)
}
function onDragging(sidebar: 0 | 2, dragging: boolean) {
  if (dragging) beginResize(sidebar)
  else finishResize()
}
function isResizeKey(event: KeyboardEvent) {
  return ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
}
function onResizeKeyDown(sidebar: 0 | 2, event: KeyboardEvent) {
  if (isResizeKey(event)) beginResize(sidebar)
}
function onResizeKeyHandled(event: KeyboardEvent) {
  // Reka emits layout synchronously at the handle, between capture and group bubbling.
  if (isResizeKey(event)) finishResize()
}
const horizontalSplitterStyles = tv(splitterTheme)({ direction: 'horizontal' })
const verticalSplitterStyles = tv(splitterTheme)({ direction: 'vertical' })
/**
 * A canvas whose view hides the panels takes the whole window when it is the only one shown, in the
 * canvas-only layout; split view keeps the panels for the other panes.
 */
// The view being worked in runs its design, which the Play button shows pressed.
const previewing = computed(() => resolveEditorProfile(store.state).live !== null)
const canvasAlone = computed(
  () => !resolveEditorProfile(store.state).panels && store.visiblePaneCount.value <= 1
)
// A board keeps its tools when its panels are away, as FigJam always shows them, while they
// draw: a pan-only preview has none. A phone keeps its drawer, which holds the panels and chat.
const toolsStay = computed(() => {
  const profile = resolveEditorProfile(store.state)
  return !profile.panelsOpen && profile.pointer === 'tools'
})
/**
 * Whether the side panels show. Hiding them keeps the splitter and its canvases mounted, so the
 * canvas keeps its drawing surfaces and split views rather than starting new ones.
 */
const showPanels = computed(() => store.state.showUI && !canvasAlone.value)
const timelineShown = computed(() => showPanels.value && propertiesTab.value === 'motion')
const notesShown = computed(() => showPanels.value && resolveEditorProfile(store.state).filmstrip)
const editor = useMessages('editor')
// Until someone else's board arrives there is nothing to edit, so its screen replaces the editor.
const { pending: roomPending } = useBoardTab(store)
</script>

<template>
  <!-- The document's own fonts, so the notice follows its tab and goes with it. -->
  <FontStatusBanner />
  <!-- Likewise the libraries it uses but can't read. -->
  <LibraryStatusBanner />
  <!-- The way out of a version, or of its read-only document, while the history panel is away. -->
  <VersionHistoryBanner v-if="isMobile || !showChrome || !showPanels" />
  <div v-if="roomPending" :key="'room-' + tab.id" class="relative flex flex-1 overflow-hidden">
    <ActiveRoomOverlay />
  </div>

  <SplitterGroup
    v-else-if="!isMobile && showChrome"
    :key="tab.id"
    ref="workspace"
    direction="horizontal"
    class="flex-1 overflow-hidden"
    @layout="displayedLayout = $event"
    @keydown="onResizeKeyHandled"
  >
    <!-- Panels that come and go keep their place through `order`, as Reka requires. -->
    <template v-if="showPanels">
      <SplitterPanel
        id="layers"
        ref="leftPanel"
        :order="0"
        :default-size="leftSize"
        :min-size="sidebarMinimum"
        :max-size="sidebarMaximum"
        class="flex"
      >
        <LayersPanel />
      </SplitterPanel>
      <SplitterResizeHandle
        data-test-id="left-splitter-handle"
        :class="horizontalSplitterStyles.handle()"
        @dragging="onDragging(0, $event)"
        @keydown.capture="onResizeKeyDown(0, $event)"
      >
        <div :class="horizontalSplitterStyles.divider()" />
      </SplitterResizeHandle>
    </template>
    <!-- Let the canvas take the remainder; its cached default must not outlive sidebar changes. -->
    <SplitterPanel id="canvas" :order="1" :min-size="30" class="flex">
      <!-- A deck keeps its speaker notes in a strip under the canvas, which a person can resize. -->
      <SplitterGroup direction="vertical" auto-save-id="slide-notes-layout" class="flex-1">
        <SplitterPanel id="stage" :order="0" :min-size="40" class="flex">
          <div class="relative flex min-w-0 flex-1">
            <CanvasSplitRoot />
            <ActiveRoomOverlay />
            <PathAdjustmentPanel />
            <PictureModeBars v-if="picture.session" />
            <EditorToolbar v-else-if="showPanels || (toolsStay && !canvasAlone)" />
            <template v-if="!showPanels">
              <WorkspacePill
                v-if="canvasAlone"
                mode="preview"
                :document-name="store.state.documentName"
                :shortcut="formatShortcut(appMenuShortcut('toggle-preview')) ?? ''"
                :motion="store.playMotionState()"
                @toggle-motion="store.togglePlayMotion()"
                @reset="store.resetPlay()"
                @leave="store.stopPlay()"
              />
              <WorkspacePill
                v-else
                mode="collapsed"
                :document-name="store.state.documentName"
                :shortcut="formatShortcut(appMenuShortcut('toggle-ui')) ?? ''"
                :chat-open="floatingChat"
                @show-ui="store.state.showUI = true"
                @toggle-chat="floatingChat = !floatingChat"
              />
              <FloatingChat v-if="!canvasAlone && floatingChat" @close="floatingChat = false" />
            </template>
          </div>
        </SplitterPanel>
        <template v-if="timelineShown">
          <SplitterResizeHandle
            data-test-id="motion-timeline-splitter-handle"
            :class="verticalSplitterStyles.handle()"
          >
            <div :class="verticalSplitterStyles.divider()" />
          </SplitterResizeHandle>
          <SplitterPanel
            id="timeline"
            :order="2"
            :default-size="30"
            :min-size="12"
            :max-size="60"
            class="flex"
          >
            <MotionTimeline />
          </SplitterPanel>
        </template>
        <template v-if="notesShown">
          <SplitterResizeHandle
            data-test-id="slide-notes-splitter-handle"
            :class="verticalSplitterStyles.handle()"
          >
            <div :class="verticalSplitterStyles.divider()" />
          </SplitterResizeHandle>
          <SplitterPanel
            id="notes"
            :order="1"
            :default-size="16"
            :min-size="8"
            :max-size="50"
            class="flex"
          >
            <SlideNotes />
          </SplitterPanel>
        </template>
      </SplitterGroup>
    </SplitterPanel>
    <template v-if="showPanels">
      <SplitterResizeHandle
        data-test-id="right-splitter-handle"
        :class="horizontalSplitterStyles.handle()"
        @dragging="onDragging(2, $event)"
        @keydown.capture="onResizeKeyDown(2, $event)"
      >
        <div :class="horizontalSplitterStyles.divider()" />
      </SplitterResizeHandle>
      <SplitterPanel
        id="properties"
        ref="rightPanel"
        :order="2"
        :default-size="rightSize"
        :min-size="sidebarMinimum"
        :max-size="sidebarMaximum"
        class="flex flex-col"
        data-picker-boundary
      >
        <div class="flex shrink-0 items-center gap-1 border-b border-border px-1.5 py-1.5">
          <CollabPanel class="min-w-0 flex-1">
            <template #actions>
              <PresentButton />
              <PrototypePlayButton />
              <IconButton
                :label="
                  editor.startPreview({
                    shortcut: formatShortcut(appMenuShortcut('toggle-preview')) ?? ''
                  })
                "
                data-test-id="editor-start-preview"
                toggle
                :active="previewing"
                @click="store.togglePlay()"
              >
                <icon-lucide-play class="size-3.5" />
              </IconButton>
            </template>
          </CollabPanel>
        </div>
        <PropertiesPanel />
      </SplitterPanel>
    </template>
  </SplitterGroup>

  <div
    v-else-if="isMobile && showChrome"
    :key="'mobile-' + tab.id"
    class="flex flex-1 overflow-hidden"
  >
    <div class="relative flex min-w-0 flex-1">
      <EditorCanvas />
      <ActiveRoomOverlay />
      <PictureModeBars v-if="picture.session" />
      <template v-else>
        <MobileHud />
        <EditorToolbar />
      </template>
    </div>
    <MobileDrawer />
  </div>

  <div v-else :key="'bare-' + tab.id" class="flex flex-1 overflow-hidden">
    <div class="relative flex min-w-0 flex-1">
      <EditorCanvas />
      <ActiveRoomOverlay />
    </div>
  </div>

  <PresentView v-if="store.state.presentation" />
  <PrototypeView v-if="store.state.prototype" />
  <VariablesDialog />
  <StatusesDialog />
  <CommentDeleteDialog />
  <RemoveBackgroundDialog v-if="removalShown" />
  <CropPictureDialog v-if="cropNeeded" />
  <NewPictureDialog v-if="newPictureNeeded" />
  <PictureModeQuestion v-if="questionNeeded" />
  <CleanCopyDialog v-if="cleanCopyNeeded" />
</template>
