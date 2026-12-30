import { detectPlatform, matchesKeyboardEvent } from '@tanstack/hotkeys'

import type { Editor, SpecBlockDirection } from '@open-pencil/core'
import type { SceneNode, TextListType } from '@open-pencil/scene-graph'

import { editorCommandShortcuts } from '#vue/editor/commands/registry'
import { typingAlignKey, type TextAlignment } from '#vue/editor/commands/text-align'
import { TEXT_STEP_SHORTCUTS, type TextStep } from '#vue/editor/commands/text-steps'

import { extendSelectionForDeletion, handleNavigationKey } from './navigation'
import type { TextSteppingActions } from './stepping'

type TextKeyboardOptions = {
  store: Editor
  canvasRef: { value: HTMLCanvasElement | null }
  getEditingNode: () => SceneNode | null
  isComposing: () => boolean
  insertText: (text: string, node: SceneNode) => void
  deleteText: (node: SceneNode, forward: boolean) => void
  resetBlink: () => void
  handleCopy: () => void
  handleCut: (node: SceneNode) => void
  handlePaste: (node: SceneNode) => Promise<void>
  handlePastePlain: (node: SceneNode) => Promise<void>
  toggleBold: (node: SceneNode) => void
  toggleItalic: (node: SceneNode) => void
  toggleUnderline: (node: SceneNode) => void
  toggleStrikethrough: (node: SceneNode) => void
  setAlignment: (alignment: TextAlignment, node: SceneNode) => void
  /** The keys that step the size, weight, line height, and letter spacing. */
  stepping: TextSteppingActions
  toggleListType: (node: SceneNode, listType: Exclude<TextListType, 'NONE'>) => void
  changeIndentation: (node: SceneNode, delta: 1 | -1) => boolean
  /** Opens where a link for the selected characters is typed, on Mod+K, if the host has one. */
  addLink?: () => void
  /** Whether a spec's open `/` menu takes the key, before the text and its blocks do. */
  specInsertTakes: (e: KeyboardEvent) => boolean
}

/** The way each arrow key moves the caret out of a block. */
const ARROW_DIRECTIONS: Partial<Record<string, SpecBlockDirection>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right'
}

/** Whether a key press is Undo or Redo, by the shortcuts and keyboard layout they have elsewhere. */
function historyKey(e: KeyboardEvent): 'undo' | 'redo' | null {
  const platform = detectPlatform()
  const pressed = (id: 'edit.undo' | 'edit.redo') =>
    editorCommandShortcuts(id, platform).some((chord) => matchesKeyboardEvent(e, chord, platform))
  if (pressed('edit.redo')) return 'redo'
  return pressed('edit.undo') ? 'undo' : null
}

const TEXT_STEPS = Object.keys(TEXT_STEP_SHORTCUTS) as TextStep[]

/** Which step a key press asks for; a character AltGr types is none. */
function stepKey(e: KeyboardEvent): TextStep | undefined {
  if (!e.altKey && !e.shiftKey) return undefined
  return TEXT_STEPS.find((step) => matchesKeyboardEvent(e, TEXT_STEP_SHORTCUTS[step]))
}

/** Undoes or redoes while text is typed, one piece of the typing at a time, the caret following. */
export function runTypingHistory(store: Editor, action: 'undo' | 'redo') {
  if (action === 'undo') store.undoAction()
  else store.redoAction()
  store.textSelectionChanged()
}

export function createTextKeyDownHandler(options: TextKeyboardOptions) {
  type MetaAction = (node: SceneNode) => void
  const metaKeyActions: Partial<Record<string, MetaAction>> = {
    KeyA: () => {
      options.store.textEditor?.selectAll()
      options.store.textSelectionChanged()
    },
    KeyC: () => options.handleCopy(),
    KeyX: (node) => options.handleCut(node),
    KeyV: (node) => void options.handlePaste(node),
    KeyB: (node) => options.toggleBold(node),
    KeyI: (node) => options.toggleItalic(node),
    KeyU: (node) => options.toggleUnderline(node),
    ...(options.addLink ? { KeyK: () => options.addLink?.() } : {})
  }

  // Figma's list shortcuts are ⌘⇧8 for bullets and ⌘⇧7 for numbers; ⌘⇧V pastes without formatting.
  const metaShiftKeyActions: Partial<Record<string, MetaAction>> = {
    Digit8: (node) => options.toggleListType(node, 'UNORDERED'),
    Digit7: (node) => options.toggleListType(node, 'ORDERED'),
    KeyV: (node) => void options.handlePastePlain(node),
    KeyX: (node) => options.toggleStrikethrough(node)
  }

  function handleMetaKey(e: KeyboardEvent, node: SceneNode) {
    // AltGr reads as Ctrl+Alt on Windows and types a character, such as the Polish ą on A.
    if (e.altKey) return
    const action = (e.shiftKey ? metaShiftKeyActions : metaKeyActions)[e.code]
    if (!action) return
    action(node)
    e.preventDefault()
  }

  /** The spec block edit each key starts, or null when the key is the text editor's. */
  const specBlockEdits: Partial<Record<string, () => Promise<void> | null>> = {
    Enter: () => options.store.splitSpecBlockAtCaret(),
    Backspace: () => options.store.joinSpecBlockAtCaret()
  }

  /**
   * Whether a spec's blocks take a plain key: Enter and Backspace at a block's start edit the
   * blocks, which runs on its own after the key, and an arrow that leaves a block moves into the
   * next. Any other key, or one with a modifier, is the text editor's.
   */
  function specBlockTakes(e: KeyboardEvent, node: SceneNode): boolean {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false
    // Enter replaces the selection, so it goes first and Enter then splits or breaks the line.
    if (e.code === 'Enter' && options.store.textEditor?.hasSelection())
      options.deleteText(node, false)
    const started = specBlockEdits[e.code]?.()
    if (started) {
      void started
      return true
    }
    const direction = ARROW_DIRECTIONS[e.code]
    return direction !== undefined && options.store.moveIntoSpecBlock(direction)
  }

  /**
   * Whether Tab types a tab into the text. A spec's prose is Markdown, where a tab at the start
   * of a line makes a code block, so only a code block in one takes it.
   */
  function typesTab(node: SceneNode): boolean {
    const parent = node.parentId ? options.store.graph.getNode(node.parentId) : undefined
    return parent?.type !== 'SPEC'
  }

  /**
   * Tab nests a list item and Shift+Tab unnests it. Elsewhere Tab types a tab, and Shift+Tab does
   * nothing: the browser would move focus off the text while it stays being edited. Whether a tab
   * was typed.
   */
  function pressTab(node: SceneNode, back: boolean): boolean {
    if (options.changeIndentation(node, back ? -1 : 1) || back || !typesTab(node)) return false
    options.insertText('\t', node)
    return true
  }

  function historyTakes(e: KeyboardEvent): boolean {
    const history = e.metaKey || e.ctrlKey ? historyKey(e) : null
    if (!history) return false
    // Taken here even with nothing to undo: the hidden input would undo its own typing instead.
    e.preventDefault()
    runTypingHistory(options.store, history)
    options.resetBlink()
    return true
  }

  function steppingTakes(e: KeyboardEvent, node: SceneNode): boolean {
    const step = stepKey(e)
    if (!step) return false
    options.stepping[step](node)
    options.resetBlink()
    e.preventDefault()
    return true
  }

  function alignTakes(e: KeyboardEvent, node: SceneNode): boolean {
    const alignment = typingAlignKey(e)
    if (!alignment) return false
    options.setAlignment(alignment, node)
    options.resetBlink()
    e.preventDefault()
    return true
  }

  function specInsertTakes(e: KeyboardEvent): boolean {
    if (!options.specInsertTakes(e)) return false
    options.resetBlink()
    e.preventDefault()
    return true
  }

  /** Whether a key is one of those taken before any that edits the text. */
  function shortcutTakes(e: KeyboardEvent, node: SceneNode): boolean {
    return historyTakes(e) || steppingTakes(e, node) || alignTakes(e, node) || specInsertTakes(e)
  }

  return function onKeyDown(e: KeyboardEvent) {
    if (options.isComposing()) return
    const editor = options.store.textEditor
    const node = options.getEditingNode()
    if (!editor || !node) return

    const isMeta = e.metaKey || e.ctrlKey
    let textChanged = false

    if (shortcutTakes(e, node)) return

    if (e.code === 'Escape') {
      options.store.commitTextEdit()
      options.canvasRef.value?.focus()
      e.preventDefault()
      return
    }

    if (specBlockTakes(e, node)) {
      options.resetBlink()
      e.preventDefault()
      return
    }

    if (e.code === 'Enter') {
      options.insertText('\n', node)
      textChanged = true
    } else if (e.code === 'Tab' && !isMeta) {
      textChanged = pressTab(node, e.shiftKey)
    } else if (e.code === 'Backspace' || e.code === 'Delete') {
      extendSelectionForDeletion(e, editor)
      options.deleteText(node, e.code === 'Delete')
      textChanged = true
    } else if (!handleNavigationKey(e, editor)) {
      if (isMeta) handleMetaKey(e, node)
      return
    }

    // Moving the caret changes no text: the overlay repaints and the panel follows it.
    if (!textChanged) options.store.textSelectionChanged()
    options.resetBlink()
    e.preventDefault()
  }
}
