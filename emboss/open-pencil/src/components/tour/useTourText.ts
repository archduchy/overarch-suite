import { computed } from 'vue'

import { formatShortcut } from '@open-pencil/vue/editor/commands'
import { useMessages } from '@open-pencil/vue/i18n'

import { useSimpleMode } from '@/app/editor/simple'
import {
  TOUR_KEY,
  TOUR_STEPS,
  tourBallBack,
  tourIndex,
  tourNothingToUndo,
  tourRun,
  tourStep,
  tourStepDone
} from '@/app/tour'
import { IS_TAURI } from '@/constants'

interface StepText {
  title: string
  text: string
  /** How to do the step without a mouse. */
  keys?: string
}

/** What the card says about the step in front, in the editor as it is and on this computer. */
export function useTourText() {
  const messages = useMessages('tour')
  const simple = useSimpleMode()
  const all = formatShortcut('Mod+A') ?? ''
  const undo = formatShortcut('Mod+Z') ?? ''
  const search = formatShortcut('Mod+K') ?? ''
  const tour = TOUR_KEY

  const undoText = computed(() => {
    const say = messages.value
    if (tourStepDone.value) return tourBallBack.value ? say.undoneBall : say.undone
    if (tourNothingToUndo.value) return say.undoNothing
    // The desktop app has its menus elsewhere.
    if (IS_TAURI) return say.undoKeyText({ undo })
    return simple.value ? say.undoButtonText({ undo }) : say.undoText({ undo })
  })

  const step = computed<StepText>(() => {
    const say = messages.value
    switch (tourStep.value?.id) {
      case 'pick':
        return { title: say.pickTitle, text: say.pickText, keys: say.pickKeys({ tour, all }) }
      case 'text':
        return { title: say.textTitle, text: say.textText, keys: say.textKeys({ tour }) }
      case 'color':
        return { title: say.colorTitle, text: say.colorText, keys: say.colorKeys({ tour }) }
      case 'move':
        return { title: say.moveTitle, text: say.moveText, keys: say.moveKeys({ tour }) }
      case 'undo':
        return {
          title: say.undoTitle,
          text: undoText.value,
          keys:
            tourNothingToUndo.value && !tourStepDone.value
              ? say.undoNothingKeys({ tour })
              : undefined
        }
      case 'save':
        return {
          title: say.saveTitle,
          text: simple.value ? say.saveSimpleText : say.saveText,
          keys: say.saveKeys({ tour })
        }
      default:
        return { title: say.endTitle, text: say.endText({ search }) }
    }
  })

  const place = computed(() =>
    tourStep.value
      ? messages.value.step({ step: tourIndex.value + 1, steps: TOUR_STEPS.length })
      : messages.value.finished
  )
  const keys = computed(() =>
    step.value.keys ? messages.value.keysLead({ keys: step.value.keys }) : undefined
  )
  /** What becomes of the practice document, on the end card. */
  const outcome = computed(() =>
    tourRun.value?.store.state.practice === false
      ? messages.value.endKept
      : messages.value.endPractice
  )
  return { messages, step, place, keys, outcome }
}
