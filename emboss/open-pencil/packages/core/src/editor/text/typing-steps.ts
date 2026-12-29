import type { EditorContext } from '#core/editor/types'

/** One key press or paste into the text being edited, before it changes the text. */
export interface TypedEdit {
  kind: 'insert' | 'delete-back' | 'delete-forward'
  /** The characters it replaces or deletes; an insertion at the caret replaces none. */
  start: number
  end: number
  /** What it types, empty for a deletion. */
  text: string
  /** Undone on its own, as a paste is, rather than with the typing around it. */
  alone?: boolean
}

/** What an edit leaves in the history once it ends. */
export interface EditSteps {
  /** The edit's step, null when it left none or a later step stands before it. */
  newest: string | null
  /** Whether that step also made the text. */
  madeText: boolean
}

/** Typing that goes on after a pause this long is a piece of its own. */
const TYPING_PAUSE_MS = 2000

/** How many pieces of one text edit undo keeps, so long typing leaves room for the steps before it. */
const TYPING_STEPS = 50

interface Piece {
  kind: TypedEdit['kind']
  /** Where the next edit of the piece happens. */
  caret: number
  endsInSpace: boolean
  at: number
}

function deletes(edit: TypedEdit): boolean {
  return edit.kind !== 'insert'
}

function pieceAfter(edit: TypedEdit, at: number): Piece | null {
  if (edit.alone) return null
  return {
    kind: edit.kind,
    caret: edit.start + edit.text.length,
    endsInSpace: /\s$/.test(edit.text),
    at
  }
}

/** Whether `edit` goes on with the piece typed so far: the same word, or the same run of deletes. */
function continues(piece: Piece, edit: TypedEdit, at: number): boolean {
  if (edit.alone || piece.kind !== edit.kind || at - piece.at > TYPING_PAUSE_MS) return false
  if (deletes(edit)) return (edit.kind === 'delete-back' ? edit.end : edit.start) === piece.caret
  if (edit.start !== piece.caret || edit.end !== edit.start) return false
  return !(piece.endsInSpace && /^\S/.test(edit.text))
}

/**
 * Splits the typing of one text edit into the undo steps Undo takes back while it goes on: a word
 * with the space after it, a run of deletions, a paste, or what follows a pause or a moved caret.
 * Once the edit ends its pieces are one step again, but for the changes made between them.
 */
export function createTypingSteps(ctx: EditorContext) {
  let piece: Piece | null = null
  let steps: string[] = []
  /** The step that made the text being typed, which its typing is part of. */
  let origin: string | null = null
  /** The steps of the changes made between the pieces, such as a style set from a shortcut. */
  let changes: string[] = []

  /** Takes note of an edit about to happen; whether it starts a new piece. */
  function starts(edit: TypedEdit): boolean {
    const at = Date.now()
    const goesOn = piece !== null && continues(piece, edit, at)
    piece = pieceAfter(edit, at)
    return !goesOn
  }

  /** The edit types into text the step `id` made for it, so once it ends the two are one step. */
  function beginFrom(id: string) {
    origin = id
  }

  /** Runs `record`, noting the step it leaves as one of the edit's pieces. */
  function record(run: () => void) {
    const before = ctx.undo.peekUndo()?.id
    run()
    const step = ctx.undo.peekUndo()?.id
    if (step === undefined || step === before) return
    steps.push(step)
    if (steps.length <= TYPING_STEPS) return
    // The oldest half becomes one step, which keeps the id of the newest of them.
    const oldest = steps.slice(0, TYPING_STEPS / 2)
    ctx.undo.joinSteps(new Set(oldest))
    steps = steps.slice(oldest.length - 1)
  }

  /** Runs a change made while typing pauses, noting the step it leaves unless it redid one. */
  function change(run: () => void) {
    piece = null
    const before = ctx.undo.peekUndo()?.id
    const redone = ctx.undo.peekRedo()?.id
    run()
    const step = ctx.undo.peekUndo()?.id
    if (step === undefined || step === before || step === redone) return
    if (ctx.undo.peekUndo(1)?.id === before) changes.push(step)
  }

  /**
   * Ends the edit, which leaves its pieces as one step; `whole` makes the changes between them
   * part of it too, as for a text that goes with the edit.
   */
  function end(whole: boolean): EditSteps {
    piece = null
    const pieces = new Set(whole ? [...steps, ...changes] : steps)
    steps = []
    changes = []
    const made = origin
    origin = null
    if (pieces.size > 1) ctx.undo.joinSteps(pieces)
    // Joined after the pieces, so typing that came to nothing is gone and leaves the step alone.
    if (made !== null) ctx.undo.joinSteps(pieces.add(made))
    const newest = ctx.undo.peekUndo()?.id
    if (newest === undefined || !pieces.has(newest)) return { newest: null, madeText: false }
    // Joined, the step that made the text has the id of the newest; apart, it still stands alone.
    const madeText = made !== null && (newest === made || ctx.undo.stateOf(made) === null)
    return { newest, madeText }
  }

  return { starts, beginFrom, change, record, end }
}
