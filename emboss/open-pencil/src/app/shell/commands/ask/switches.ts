/**
 * What can be on or off and is asked for in words. A menu item flips whatever way it stands,
 * which is wrong for a question: "show the grid" must not hide a grid that shows already.
 */
import type { SceneNode } from '@open-pencil/scene-graph'
import { createTextFormattingActions } from '@open-pencil/vue/canvas/text-edit'
import { clipChange } from '@open-pencil/vue/editor/commands'
import type { CommandPaletteItem } from '@open-pencil/vue/primitives/CommandPalette'

import { floatingChatOpen, openChat, propertiesTab } from '@/app/ai/chat/panel'
import type { EditorStore } from '@/app/editor/active-store'
import { onCanvasSelection } from '@/app/shell/commands/focused'

export interface AskSwitch {
  /** Undefined where some of the picked layers have it and others do not. */
  isOn: () => boolean | undefined
  set: (on: boolean) => void
}

/** Whether all of them have it, none does (or there are none), or only some do. */
function shared<T>(all: readonly T[], has: (one: T) => boolean): boolean | undefined {
  const having = all.filter(has).length
  if (having === 0) return false
  return having === all.length ? true : undefined
}

type Formatting = ReturnType<typeof createTextFormattingActions>
type ShownStyle = Pick<SceneNode, 'fontWeight' | 'italic' | 'textDecoration'>

const FORMATS: Readonly<
  Record<
    string,
    {
      toggle: Exclude<keyof Formatting, 'setAlignment'>
      label: string
      has: (style: ShownStyle) => boolean
    }
  >
> = {
  'text.bold': { toggle: 'toggleBold', label: 'Bold', has: (style) => style.fontWeight >= 700 },
  'text.italic': { toggle: 'toggleItalic', label: 'Italic', has: (style) => style.italic },
  'text.underline': {
    toggle: 'toggleUnderline',
    label: 'Underline',
    has: (style) => style.textDecoration === 'UNDERLINE'
  },
  'text.strikethrough': {
    toggle: 'toggleStrikethrough',
    label: 'Strikethrough',
    has: (style) => style.textDecoration === 'STRIKETHROUGH'
  }
}

/** Bold and the like, on the picked texts or on the characters selected in the one being typed. */
function formatSwitch(store: EditorStore, id: string): AskSwitch {
  const { toggle, label, has } = FORMATS[id]
  const texts = () => store.getSelectedNodes().filter(({ type }) => type === 'TEXT')
  const isOnIn = (text: SceneNode): boolean | undefined => {
    const styles = store.getTextSelectionStyles(text)
    return shared<ShownStyle>(
      styles.length > 0 ? styles.map((style) => ({ ...text, ...style })) : [text],
      has
    )
  }
  return {
    isOn: () => {
      const states = texts().map(isOnIn)
      return states.every((state) => state === states[0]) ? (states.at(0) ?? false) : undefined
    },
    set: (on) =>
      onCanvasSelection(() => {
        const formatting = createTextFormattingActions(store)
        if (on) {
          formatting[toggle](...texts())
          return
        }
        store.undo.runBatch(label, () => {
          for (const { id: textId } of texts()) {
            const run = (state: boolean) => {
              const text = store.graph.getNode(textId)
              if (text && isOnIn(text) !== state) formatting[toggle](text)
            }
            // A text that has it in places gets it everywhere before it can be taken away.
            const text = store.graph.getNode(textId)
            if (text && isOnIn(text) === undefined) run(true)
            run(false)
          }
        })
      })()
  }
}

/** What the picked layers are, set on each instead of flipped: some may be that way already. */
function layerSwitch(
  store: EditorStore,
  has: (node: SceneNode) => boolean,
  labels: { on: string; off: string },
  change: (id: string, on: boolean) => void
): AskSwitch {
  return {
    isOn: () => shared(store.getSelectedNodes(), has),
    set: (on) => {
      const others = store.getSelectedNodes().filter((node) => has(node) !== on)
      store.undo.runBatch(on ? labels.on : labels.off, () => {
        for (const { id } of others) change(id, on)
      })
    }
  }
}

function isChatShown(store: EditorStore, mobile: boolean): boolean {
  const { state } = store
  if (mobile) return state.activeRibbonTab === 'ai' && state.mobileDrawerSnap !== 'closed'
  return state.showUI ? propertiesTab.value === 'ai' : floatingChatOpen(store).value
}

/** Turns an item that flips when chosen into one that can be set. */
function flipped(isOn: () => boolean, flip: () => void): AskSwitch {
  return {
    isOn,
    set: (on) => {
      if (isOn() !== on) flip()
    }
  }
}

/** The answer as something to turn on or off, or undefined for one that is neither. */
export function switchOf(
  store: EditorStore,
  item: CommandPaletteItem,
  mobile: boolean
): AskSwitch | undefined {
  const { id, checked, onSelect } = item
  const flip = () => onSelect?.()
  if (checked !== undefined) return flipped(() => checked, flip)
  if (id in FORMATS) return formatSwitch(store, id)
  switch (id) {
    case 'toggle-ui':
      return flipped(() => store.state.showUI, flip)
    case 'toggle-ai': {
      const chat = flipped(() => isChatShown(store, mobile), flip)
      return { ...chat, set: (on) => (on ? openChat(store, mobile) : chat.set(false)) }
    }
    case 'toggle-frame-play':
      return flipped(() => {
        const [frameId] = store.state.selectedIds
        return Boolean(frameId) && store.framePlay(frameId).state !== null
      }, flip)
    case 'selection.toggleMask':
      return flipped(() => store.getSelectedNodes().some(({ isMask }) => isMask), flip)
    case 'selection.toggleClip':
      return flipped(
        () => clipChange(store.graph, store.getSelectedNodes())?.isClipped === false,
        flip
      )
    case 'selection.toggleLock':
      return layerSwitch(
        store,
        ({ locked }) => locked,
        { on: 'Lock layer', off: 'Unlock layer' },
        (layerId) => store.toggleNodeLock(layerId)
      )
    case 'selection.toggleVisibility':
      return layerSwitch(
        store,
        ({ visible }) => visible,
        { on: 'Show layer', off: 'Hide layer' },
        (layerId, on) => store.setNodeVisibility(layerId, on)
      )
    default:
      return undefined
  }
}
