import { useEventListener } from '@vueuse/core'
import { shallowRef, type Ref } from 'vue'

import type { Editor } from '@open-pencil/core'

import { isInputElement } from '#vue/editor/keyboard/focus'
import { useMessages } from '#vue/i18n'

import { createTextClipboardActions } from './clipboard'
import { createCaretBlink, createTextCompositionHandlers, createTextEditActions } from './editing'
import { createTextFormattingActions } from './formatting'
import { createTextKeyDownHandler, runTypingHistory } from './keyboard'
import { createTextListActions } from './paragraphs'
import { createSpecInsertKeys } from './spec-insert'
import { misspelledRangeAt } from './spelling'
import { createTextSteppingActions } from './stepping'
import { focusTextAreaOnCanvasPointerDown, useTextEditingSession } from './textarea'

/**
 * Bridges DOM text input and the editor's canvas text-editing model.
 *
 * This composable manages textarea-backed input, IME composition, caret
 * blinking, keyboard editing behavior, text formatting shortcuts, and syncing
 * text/style-run updates back into the scene graph.
 */
/** The characters that close inline Markdown in a spec: emphasis, strikethrough, and code. */
const MARK_DELIMITERS: ReadonlySet<string> = new Set(['*', '_', '~', '`'])

export function useTextEdit(
  canvasRef: Ref<HTMLCanvasElement | null>,
  store: Editor,
  options?: {
    isEnabled?: () => boolean
    /** Opens where a link for the selected characters is typed, which Mod+K asks for. */
    addLink?: () => void
  }
) {
  const textareaRef = shallowRef<HTMLTextAreaElement | null>(null)
  const panels = useMessages('panels')
  const { resetBlink, stopBlink } = createCaretBlink(store)
  const {
    getEditingNode,
    insertText,
    replaceComposedText,
    restoreComposition,
    finishComposition,
    deleteText
  } = createTextEditActions(store)
  const formatting = createTextFormattingActions(store)
  const { toggleBold, toggleItalic, toggleUnderline, toggleStrikethrough } = formatting
  const { toggleListType, changeIndentation } = createTextListActions(store)

  const { handleCopy, handleCut, handlePaste, handlePastePlain } = createTextClipboardActions({
    store,
    insertText,
    deleteText,
    resetBlink
  })
  const {
    isComposing,
    onCompositionStart,
    onCompositionUpdate,
    onCompositionEnd,
    onInput,
    resetComposition
  } = createTextCompositionHandlers({
    textareaRef,
    getEditingNode,
    // A space typed after shorthand at the start of a spec paragraph turns it into its kind,
    // and a delimiter closing inline Markdown, such as the last `*` of `**bold**`, styles it.
    insertText: (text, node) => {
      insertText(text, node)
      // `- ` or `1. ` starts a list, as in Figma; a spec reads its own shorthand.
      if (text === ' ') {
        if (!store.applyListShorthand()) void store.applySpecShorthand()
      } else if (MARK_DELIMITERS.has(text)) void store.applySpecInlineMark()
      // A `/` starting a word opens the menu of blocks to insert.
      else if (text === '/') store.openSpecInsertMenu()
    },
    replaceComposedText,
    restoreComposition,
    // Text an input method commits opens the `/` menu as typed text does.
    finishComposition: () => {
      finishComposition()
      store.openSpecInsertMenu()
    },
    resetBlink
  })

  const onKeyDown = createTextKeyDownHandler({
    store,
    canvasRef,
    getEditingNode,
    isComposing,
    insertText,
    deleteText,
    resetBlink,
    handleCopy,
    handleCut,
    handlePaste,
    handlePastePlain,
    toggleBold,
    toggleItalic,
    toggleUnderline,
    toggleStrikethrough,
    setAlignment: (alignment, node) => formatting.setAlignment(alignment, node),
    stepping: createTextSteppingActions(store),
    toggleListType,
    changeIndentation,
    addLink: options?.addLink,
    specInsertTakes: createSpecInsertKeys(store, () => panels.value)
  })

  // An undo the browser starts itself, as from its Edit menu, is the text's own, not the input's.
  function onBeforeInput(event: InputEvent) {
    if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return
    event.preventDefault()
    runTypingHistory(store, event.inputType === 'historyUndo' ? 'undo' : 'redo')
    resetBlink()
  }

  useEventListener(textareaRef, 'beforeinput', onBeforeInput)
  useEventListener(textareaRef, 'input', onInput)
  useEventListener(textareaRef, 'compositionstart', onCompositionStart)
  useEventListener(textareaRef, 'compositionupdate', onCompositionUpdate)
  useEventListener(textareaRef, 'compositionend', onCompositionEnd)
  useEventListener(textareaRef, 'keydown', onKeyDown)
  useEventListener(canvasRef, 'mousedown', (event) => {
    // A right-click opens a menu, which closes when anything else takes focus.
    if (event.button !== 2) focusTextAreaOnCanvasPointerDown(textareaRef, store)
  })

  useTextEditingSession({
    store,
    textareaRef,
    resetBlink,
    stopBlink,
    resetComposition,
    isEnabled: options?.isEnabled
  })

  /** Replaces characters of the text being edited as one undo step, in the style they had. */
  function replaceText(start: number, end: number, text: string) {
    const node = getEditingNode()
    const state = store.textEditor?.state
    if (!node || !state) return
    state.selectionAnchor = start
    state.cursor = end
    insertText(text, node, { alone: true })
    resetBlink()
  }

  return {
    /** The word the host's spell checker underlines under the pointer in the text being edited. */
    misspelledAt: (event: MouseEvent) => misspelledRangeAt(store, canvasRef.value, event),
    replaceText,
    /** Puts focus back into the text being edited after a menu over it closes, unless a field has it. */
    resumeTyping: () => {
      if (!isInputElement(document.activeElement)) textareaRef.value?.focus()
    }
  }
}
