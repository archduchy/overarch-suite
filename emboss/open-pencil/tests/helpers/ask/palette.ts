import { computed, createRenderer, defineComponent, h } from 'vue'

import { provideEditor } from '@open-pencil/vue'
import {
  useCommandPalette,
  type CommandPaletteGroup
} from '@open-pencil/vue/primitives/CommandPalette'

import { setActiveEditorStore } from '@/app/editor/active-store'
import { createEditorStore } from '@/app/editor/session/create'
import { createTab } from '@/app/tabs'

import './icons'

// After the icons have their stand-ins, which imports at the top would come before.
const { usePagePaletteGroup } = await import('@/app/editor/pages/palette')
const { useAsk } = await import('@/app/shell/commands/ask/use-ask')
const { useAppMenu } = await import('@/app/shell/menu/app-menu')
const { toolIcons } = await import('@/components/icons')
const { useToolLabels } = await import('@/components/toolbar/labels')

/** Draws nothing: enough to run a component as a browser does, which keeps what it computed. */
const { createApp } = createRenderer<object, object>({
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  insert: () => undefined,
  remove: () => undefined,
  setText: () => undefined,
  setElementText: () => undefined,
  patchProp: () => undefined,
  parentNode: () => null,
  nextSibling: () => null
})

/** The command palette with everything it offers, as the editor shows it for a document. */
export function openPalette(store = createEditorStore(), more: CommandPaletteGroup[] = []) {
  createTab(store)
  setActiveEditorStore(store)
  const parts: ReturnType<typeof build>[] = []
  function build() {
    const { commandGroups } = useAppMenu()
    const pages = usePagePaletteGroup()
    const groups = computed(() => [pages.value ?? [], commandGroups.value, more].flat())
    const ask = useAsk({ groups, toolLabels: useToolLabels(), toolIcons })
    const palette = useCommandPalette(() => ({ groups: groups.value, rank: ask.rank }))
    return { groups, ask, palette }
  }
  const Palette = defineComponent(() => {
    parts.push(build())
    return () => null
  })
  createApp(
    defineComponent(() => {
      provideEditor(store)
      return () => h(Palette)
    })
  ).mount({})
  const [{ groups, ask, palette }] = parts
  return {
    store,
    groups,
    items: ask.items,
    palette,
    /** What the palette shows for a question, the first answer first. */
    answers(said: string) {
      palette.searchTerm.value = said
      return palette.filteredGroups.value.flatMap((group) => group.items)
    },
    headings(said: string) {
      palette.searchTerm.value = said
      return palette.filteredGroups.value.map(({ label }) => label)
    }
  }
}
