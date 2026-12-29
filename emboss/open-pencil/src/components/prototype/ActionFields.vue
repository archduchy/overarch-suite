<script setup lang="ts">
import { tv } from 'tailwind-variants'
import { computed, useId, useTemplateRef, watchPostEffect } from 'vue'

import type { SceneNode } from '@open-pencil/scene-graph'
import {
  defaultPrototypeTransition,
  MAX_ACTION_DEPTH,
  pageScreens,
  screenOf,
  type ActionPath,
  type PrototypeAction,
  type PrototypeLink
} from '@open-pencil/scene-graph/prototype'
import { useMessages } from '@open-pencil/vue/i18n'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'

import { isGuestBoard } from '@/app/collab/hosting/boards'
import { useEditorStore } from '@/app/editor/active-store'
import { newBlocks } from '@/app/editor/prototype/blocks'
import {
  ACTION_KINDS,
  actionKind,
  usePrototypeLabels,
  type ActionKind
} from '@/app/editor/prototype/labels'
import IconButton from '@/components/ui/button/IconButton.vue'
import PanelFieldGroup from '@/components/ui/panel/PanelFieldGroup.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import AppCheckbox from '@/components/ui/toggle/AppCheckbox.vue'
import panelTheme from '@/theme/prototype/panel'

import ActionFieldsConditional from './ActionFieldsConditional.vue'
import ActionFieldsMode from './ActionFieldsMode.vue'
import ActionFieldsVariable from './ActionFieldsVariable.vue'
import CommitInput from './CommitInput.vue'
import OverlayFields from './OverlayFields.vue'
import TransitionFields from './TransitionFields.vue'
import type { ActionReorder } from './useActionReorder'

/** One action of an interaction: what it does, where it goes, and how it gets there. */
const { action, source, removable, path, reorder } = defineProps<{
  action: PrototypeAction
  source: SceneNode
  removable: boolean
  /** Where it is among the interaction's actions. */
  path: ActionPath
  reorder: ActionReorder
}>()
const emit = defineEmits<{
  /** Changes that share a `gesture`, such as a color picker's drag, are one undo step. */
  change: [action: PrototypeAction, gesture?: string]
  remove: []
}>()
const store = useEditorStore()
const { messages, actions } = usePrototypeLabels()
const boards = useMessages('collaboration/hosting')
/** On someone else's board only the host adds addresses, as its app would open them. */
const keepsLinks = computed(() => isGuestBoard(store))
const ui = tv(panelTheme)()
const id = useId()

/** How many conditionals it is inside of. */
const depth = computed(() => (path.length - 1) / 2)
const dropAt = computed(() => reorder.dropAt(path))
const grip = useTemplateRef('grip')
// Runs after render, as a moved action's grip is another one, which may only now be there.
watchPostEffect(() => {
  if (!grip.value || !reorder.takesFocus(path)) return
  grip.value.focus()
  reorder.focusTaken()
})
function onGripKey(event: KeyboardEvent) {
  if (event.key === 'ArrowUp') reorder.step(path, -1)
  else if (event.key === 'ArrowDown') reorder.step(path, 1)
  else return
  event.preventDefault()
}

/** The other variants of the set the layer is in, or is an instance of a variant of. */
const variants = useSceneComputed<SceneNode[]>(() => {
  const { graph } = store
  const variant = graph.closest(source.id, (node) => {
    const component = node.type === 'INSTANCE' ? graph.getMainComponent(node.id) : node
    const parent = component?.parentId ? graph.getNode(component.parentId) : undefined
    return parent?.type === 'COMPONENT_SET'
  })
  const component = variant?.type === 'INSTANCE' ? graph.getMainComponent(variant.id) : variant
  if (!component?.parentId) return []
  return graph.getChildren(component.parentId).filter(({ id: other }) => other !== component.id)
})
const screen = useSceneComputed(() => screenOf(store.graph, source.id) ?? null)

/** The layers an action of a kind can go to. */
function destinations(navigation: PrototypeLink['navigation']): SceneNode[] {
  if (navigation === 'CHANGE_TO') return variants.value
  if (navigation === 'SCROLL_TO')
    return screen.value
      ? store.graph
          .flattenTree(screen.value.id)
          .flatMap(({ node }) => (node.id === source.id ? [] : [node]))
      : []
  return pageScreens(store.graph, store.state.currentPageId).filter(
    (node) => node.id !== screen.value?.id
  )
}

/** Whether an action can become of a kind here. */
function offers(kind: ActionKind): boolean {
  if (kind === 'CHANGE_TO') return variants.value.length > 0
  if (kind === 'URL') return !keepsLinks.value
  return kind !== 'CONDITIONAL' || depth.value < MAX_ACTION_DEPTH
}
const kindOptions = computed(() => {
  const kinds: ActionKind[] = ACTION_KINDS.filter(
    (kind) => kind === actionKind(action) || offers(kind)
  )
  if (action.type === 'OTHER') kinds.unshift('OTHER')
  return kinds.map((value) => ({ value, label: actions.value[value] }))
})

/** The transition a link keeps as it becomes another kind, which may not move the same way. */
function transitionFor(navigation: PrototypeLink['navigation']) {
  const current = action.type === 'NODE' ? action.transition : defaultPrototypeTransition()
  const scrolls = navigation === 'SCROLL_TO'
  if (scrolls === (current.style === 'SCROLL_ANIMATE') || current.style === 'NONE') return current
  return { ...current, style: scrolls ? ('SCROLL_ANIMATE' as const) : ('DISSOLVE' as const) }
}

function become(kind: ActionKind): PrototypeAction | null {
  if (kind === 'OTHER') return null
  if (kind === 'URL') return { type: 'URL', url: '' }
  if (kind === 'NONE' || kind === 'BACK' || kind === 'CLOSE') return { type: kind }
  if (kind === 'SET_VARIABLE') return { type: kind, variableId: null, value: null }
  if (kind === 'SET_VARIABLE_MODE') return { type: kind, collectionId: null, modeId: null }
  if (kind === 'CONDITIONAL') return { type: kind, blocks: newBlocks() }
  const current = action.type === 'NODE' ? action.targetId : null
  const kept = destinations(kind).some((node) => node.id === current)
  return {
    type: 'NODE',
    targetId: kept ? current : null,
    navigation: kind,
    transition: transitionFor(kind)
  }
}
const kind = computed({
  get: () => actionKind(action),
  set: (next: ActionKind) => {
    const changed = become(next)
    if (changed) emit('change', changed)
  }
})

function change(changed: PrototypeAction, gesture?: string) {
  emit('change', changed, gesture)
}

const link = computed(() => (action.type === 'NODE' ? action : null))
const targetOptions = useSceneComputed(() =>
  link.value
    ? destinations(link.value.navigation).map((node) => ({ value: node.id, label: node.name }))
    : []
)
const target = useSceneComputed(() => {
  const targetId = link.value?.targetId
  return targetId ? (store.graph.getNode(targetId) ?? null) : null
})
/** What the menu reads for a link to a deleted layer or one it does not list. */
const targetName = useSceneComputed(() => {
  if (!link.value?.targetId) return messages.value.noDestination
  // Read from the graph, as a renamed layer is the same object and would not update the name.
  return store.graph.getNode(link.value.targetId)?.name ?? messages.value.missingDestination
})
const targetId = computed({
  get: () => link.value?.targetId ?? '',
  set: (next: string) => link.value && emit('change', { ...link.value, targetId: next })
})
const opensOverlay = computed(
  () => link.value?.navigation === 'OVERLAY' || link.value?.navigation === 'SWAP'
)
/** Whether a link can keep how far this screen has scrolled. */
const canPreserveScroll = useSceneComputed(
  () => link.value?.navigation === 'NAVIGATE' && screen.value?.scrollDirection !== 'NONE'
)
</script>

<template>
  <div
    :ref="(element) => reorder.setupAction(element, path)"
    :class="ui.action()"
    :data-dragging="reorder.isDragging(path) || undefined"
    data-test-id="interaction-action"
  >
    <div
      v-if="dropAt"
      :class="[ui.drop(), dropAt === 'before' ? 'top-0' : 'bottom-0']"
      data-test-id="action-drop"
    />
    <PanelFieldGroup :label="messages.action">
      <div :class="ui.actionHead()" data-action-head>
        <IconButton
          v-show="reorder.moves(path)"
          ref="grip"
          :class="ui.grip()"
          :label="messages.moveAction({ action: actions[kind] })"
          aria-keyshortcuts="ArrowUp ArrowDown"
          data-action-grip
          data-test-id="action-grip"
          @keydown="onGripKey"
        >
          <icon-lucide-grip-vertical class="size-3.5" />
        </IconButton>
        <AppSelect
          v-model="kind"
          class="min-w-0 flex-1"
          :label="messages.action"
          :options="kindOptions"
          data-property="action-kind"
        />
        <IconButton v-if="removable" :label="messages.removeAction" @click="emit('remove')">
          <icon-lucide-minus class="size-3.5" />
        </IconButton>
      </div>
    </PanelFieldGroup>
    <p v-if="action.type === 'OTHER'" :class="ui.hint()">{{ messages.keptAction }}</p>

    <template v-if="action.type === 'URL'">
      <PanelFieldGroup :label="messages.url">
        <CommitInput
          :value="action.url"
          type="url"
          :label="messages.url"
          name="action-url"
          :disabled="keepsLinks"
          @commit="emit('change', { ...action, url: $event })"
        />
      </PanelFieldGroup>
      <p v-if="keepsLinks" :class="ui.hint()">{{ boards.guestLinks }}</p>
      <label :class="ui.option()">
        <AppCheckbox
          :model-value="action.newTab ?? false"
          :ariaLabelledby="`${id}-tab`"
          data-property="action-new-tab"
          @update:model-value="emit('change', { ...action, newTab: $event })"
        />
        <span :id="`${id}-tab`">{{ messages.newTab }}</span>
      </label>
    </template>

    <ActionFieldsVariable
      v-if="action.type === 'SET_VARIABLE'"
      :action="action"
      :source="source"
      @change="change"
    />
    <ActionFieldsMode
      v-if="action.type === 'SET_VARIABLE_MODE'"
      :action="action"
      @change="change"
    />
    <ActionFieldsConditional
      v-if="action.type === 'CONDITIONAL'"
      :conditional="action"
      :source="source"
      :path="path"
      :reorder="reorder"
      @change="change"
    >
      <template #action="{ action: inner, path: at, change: changeInner, remove }">
        <ActionFields
          :action="inner"
          :source="source"
          :path="at"
          :reorder="reorder"
          removable
          @change="changeInner"
          @remove="remove"
        />
      </template>
    </ActionFieldsConditional>

    <template v-if="link">
      <PanelFieldGroup :label="messages.destination">
        <AppSelect
          v-model="targetId"
          :label="messages.destination"
          :options="targetOptions"
          :placeholder="targetName"
          data-property="action-destination"
        />
      </PanelFieldGroup>
      <OverlayFields
        v-if="opensOverlay && target"
        :target="target"
        :link="link"
        @change="emit('change', $event)"
      />
      <TransitionFields :link="link" @change="emit('change', $event)" />
      <label v-if="canPreserveScroll" :class="ui.option()">
        <AppCheckbox
          :model-value="link.preserveScroll ?? false"
          :ariaLabelledby="`${id}-scroll`"
          data-property="action-preserve-scroll"
          @update:model-value="emit('change', { ...link, preserveScroll: $event })"
        />
        <span :id="`${id}-scroll`">{{ messages.preserveScroll }}</span>
      </label>
    </template>
  </div>
</template>
