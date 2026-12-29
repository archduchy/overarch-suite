import { computed, reactive, shallowRef } from 'vue'

import type {
  Editor,
  OffsetJoin,
  PathAdjustment,
  PathAdjustmentAmount,
  PathAdjustmentKind
} from '@open-pencil/core'

import { useEditor } from '#vue/editor/context'
import { useEditorEvent } from '#vue/editor/events/use'

/** What the commands start with, shown at once so the first look is of a changed path. */
const FIRST_AMOUNT: Record<PathAdjustmentKind, number> = { offset: 10, simplify: 20 }

interface OpenAdjustment {
  graph: Editor['graph']
  session: PathAdjustment
  settings: { amount: number; join: OffsetJoin; fits: boolean }
}

/** The Offset path or Simplify path being tried out: one at a time across documents. */
const open = shallowRef<OpenAdjustment | null>(null)

let applying = false

function apply(adjustment: OpenAdjustment, to: Partial<PathAdjustmentAmount>) {
  const { settings, session } = adjustment
  Object.assign(settings, to)
  applying = true
  try {
    settings.fits = session.update({ amount: settings.amount, join: settings.join })
  } finally {
    applying = false
  }
}

/** Starts Offset path or Simplify path on the selection, for the host's panel to adjust. */
export function openPathAdjustment(editor: Editor, kind: PathAdjustmentKind): void {
  // Running the command again starts over on the paths as the last run left them.
  open.value = null
  const session = editor.startPathAdjustment(editor.getSelectedNodes(), kind)
  if (!session) return
  const settings = reactive({ amount: FIRST_AMOUNT[kind], join: 'MITER' as const, fits: true })
  const adjustment: OpenAdjustment = { graph: editor.graph, session, settings }
  apply(adjustment, {})
  open.value = adjustment
}

/**
 * The Offset path or Simplify path open on this editor's document, for a panel with its amount.
 * It closes, keeping the paths as they are, when the selection changes or something else is
 * edited or undone.
 */
export function usePathAdjustment() {
  const editor = useEditor()
  const current = computed(() => open.value)

  function closeWhenOver(selectionChanged: boolean) {
    const adjustment = open.value
    if (applying || adjustment?.graph !== editor.graph) return
    if (selectionChanged || !adjustment.session.isActive()) open.value = null
  }
  useEditorEvent('selection:changed', () => closeWhenOver(true))
  useEditorEvent('history:changed', () => closeWhenOver(false))

  return {
    /** The command being adjusted, or null; another document's is not this editor's. */
    kind: computed(() =>
      current.value?.graph === editor.graph ? current.value.session.kind : null
    ),
    amount: computed(() => current.value?.settings.amount ?? 0),
    join: computed(() => current.value?.settings.join ?? 'MITER'),
    /** False when a path would vanish at this amount, and so keeps its outline. */
    fits: computed(() => current.value?.settings.fits ?? true),
    setAmount: (amount: number) => open.value && apply(open.value, { amount }),
    setJoin: (join: OffsetJoin) => open.value && apply(open.value, { join }),
    /** Keeps the paths as shown. */
    done: () => {
      open.value = null
    },
    /** Puts the paths back as they were. */
    cancel: () => {
      const adjustment = open.value
      open.value = null
      adjustment?.session.cancel()
    }
  }
}
