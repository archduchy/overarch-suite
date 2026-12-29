import type { Component } from 'vue'
import IconCentre from '~icons/lucide/align-center-horizontal'
import IconBlend from '~icons/lucide/blend'
import IconButton from '~icons/lucide/rectangle-ellipsis'
import IconShadow from '~icons/lucide/square-stack'

import type { MessagesOf } from '@open-pencil/vue/i18n'

import type { EditorStore } from '@/app/editor/active-store'
import type { RevealTarget } from '@/app/shell/reveal'

import { makeButton } from './edits/button'
import { centreOnPage } from './edits/centre'
import { makeSeeThrough, putShadowOn } from './edits/look'
import type { AskOutcome } from './edits/picked'

type AskMessages = MessagesOf<'ask'>

/** A command made for asking, where the editor had none under one name. */
export interface AskCommand {
  id: string
  label: keyof Pick<AskMessages, 'button' | 'centre' | 'shadow' | 'seeThrough'>
  about: keyof Pick<AskMessages, 'buttonAbout' | 'centreAbout' | 'shadowAbout' | 'seeThroughAbout'>
  icon: Component
  /** Makes the change; the name is what the undo step is called. */
  run: (store: EditorStore, name: string, buttonName: string) => AskOutcome
  /** What to say when the layers were like that already, and where to change it. */
  already: keyof Pick<
    AskMessages,
    'buttonAlready' | 'centredAlready' | 'shadowAlready' | 'seeThroughAlready'
  >
  alreadyAt?: RevealTarget
}

export const ASK_COMMANDS: readonly AskCommand[] = [
  {
    id: 'ask.button',
    label: 'button',
    about: 'buttonAbout',
    icon: IconButton,
    run: (store, step, name) => makeButton(store, { step, name, text: name }),
    already: 'buttonAlready'
  },
  {
    id: 'ask.centre',
    label: 'centre',
    about: 'centreAbout',
    icon: IconCentre,
    run: centreOnPage,
    already: 'centredAlready'
  },
  {
    id: 'ask.shadow',
    label: 'shadow',
    about: 'shadowAbout',
    icon: IconShadow,
    run: putShadowOn,
    already: 'shadowAlready',
    alreadyAt: { section: 'effects' }
  },
  {
    id: 'ask.see-through',
    label: 'seeThrough',
    about: 'seeThroughAbout',
    icon: IconBlend,
    run: makeSeeThrough,
    already: 'seeThroughAlready',
    alreadyAt: { section: 'appearance', testId: 'opacity' }
  }
]
