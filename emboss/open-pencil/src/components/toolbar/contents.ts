import { computed, type Ref } from 'vue'

import { offersVectorTools, resolveEditorProfile, type Tool } from '@open-pencil/core'
import { useMessages } from '@open-pencil/vue/i18n'

import type { EditorStore } from '@/app/editor/active-store'
import { showsSimple } from '@/app/editor/simple'
import { SHAPES_TOOL, simpleToolbarLayout, useHoldingTool } from '@/app/editor/simple/toolbar'
import {
  hiddenToolbarActions,
  shownToolbarActions,
  toolbarItems,
  toolbarLayoutFor,
  VECTOR_EDIT_TOOLBAR_LAYOUT
} from '@/app/editor/toolbar/layout'
import { toolShortcutLabels } from '@/app/editor/toolbar/shortcuts'
import { appPreferences } from '@/app/settings/preferences/store'

import { useToolLabels } from './labels'

/**
 * What the editor's toolbar shows: the saved layout, narrowed to the tools the document offers, or
 * the tools for the path being edited. The simple editor has a short toolbar of its own, which a
 * phone, whose toolbar is laid out for it, does without.
 */
export function useToolbarContents(store: EditorStore, isMobile: Readonly<Ref<boolean>>) {
  const toolLabels = useToolLabels()
  const profile = computed(() => resolveEditorProfile(store.state))
  const toolShortcuts = computed(() => toolShortcutLabels(profile.value.toolKeys))
  const editsPath = computed(() => profile.value.tools === null && offersVectorTools(store.state))
  const simpleMessages = useMessages('simple')
  const holding = useHoldingTool()
  const short = computed(
    () =>
      showsSimple(store.state) &&
      !isMobile.value &&
      !editsPath.value &&
      profile.value.tools === null
  )
  const layout = computed(() => {
    if (editsPath.value) return VECTOR_EDIT_TOOLBAR_LAYOUT
    if (short.value) return simpleToolbarLayout(store.state.activeTool, holding.value)
    return toolbarLayoutFor(appPreferences.value.toolbar, profile.value.tools)
  })
  /** What the short toolbar's buttons say: the tool, and one word for all the shapes. */
  const words = computed((): Partial<Record<Tool, string>> | undefined =>
    short.value ? { ...toolLabels.value, [SHAPES_TOOL]: simpleMessages.value.shapes } : undefined
  )
  const items = computed(() => toolbarItems(layout.value, toolLabels.value, toolShortcuts.value))
  const tools = computed(() =>
    items.value.flatMap((item) => (item.kind === 'tool' ? [item.tool] : []))
  )
  const actions = computed(() => shownToolbarActions(items.value))
  const hiddenActions = computed(() => hiddenToolbarActions(items.value, profile.value.edits))
  /** A profile that fixes the tools, as a board's does, has nothing to customize, as in FigJam. */
  const customizable = computed(
    () => profile.value.tools === null && !editsPath.value && !short.value
  )

  return {
    toolLabels,
    toolShortcuts,
    items,
    tools,
    actions,
    hiddenActions,
    customizable,
    short,
    words
  }
}
