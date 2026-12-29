import { isEqual } from 'es-toolkit'
import { computed, toValue, type Component, type MaybeRefOrGetter } from 'vue'

import { resolveEditorProfile, type Tool } from '@open-pencil/core'
import { useViewportKind } from '@open-pencil/vue/editor/viewport-kind'
import { useMessages, type MessagesOf } from '@open-pencil/vue/i18n'
import type {
  CommandPaletteGroup,
  CommandPaletteItem,
  CommandPaletteRank
} from '@open-pencil/vue/primitives/CommandPalette'

import { sharePanelOpen } from '@/app/collab/share-panel'
import { useEditorStore } from '@/app/editor/active-store'
import { showPageList } from '@/app/editor/pages/list'
import { useSimpleMode } from '@/app/editor/simple'
import { openSettingsDialog } from '@/app/settings/dialog'
import { reveal, type RevealTarget, type SECTION_TABS } from '@/app/shell/reveal'
import { toast } from '@/app/shell/ui'
import { showsDocument } from '@/app/tabs'

import { isAboutApp, onlyMakes } from './about'
import { afterPaletteCloses } from './after-close'
import { ASK_COMMANDS, type AskCommand } from './commands'
import { layersMayChange, type AskOutcome } from './edits/picked'
import { createAskSearch, type AskEntry } from './match'
import { isPicked, type AskNeed } from './needs'
import { PHRASES } from './phrases'
import { PLACES, type AskPlace } from './places'
import { plainName, rankAnswers } from './rank'
import { switchOf } from './switches'
import { askedTools, toolAdvice, toolAnswerId } from './tools'
import { isChoice, wantedOn } from './wanted'
import { waysOf } from './ways'
import { wordsOf } from './words'

type AskMessages = MessagesOf<'ask'>

/** Offered when nothing fits: what most people start with, and where to read more. */
const FALLBACK = ['tool.TEXT', 'tool.RECTANGLE', 'place', 'tour.start', 'help-shortcuts'] as const

/**
 * Commands that wait until the palette has given the focus back: those on the canvas selection do
 * nothing while a text field such as the search has it, and the tour returns it when it ends.
 */
const WAITS_FOR_FOCUS =
  /^(text\.(?!spell-check$)|arrange\.align-|paste-|copy-properties$|selection\.rename$|tour\.start$)/

/** What a command needs picked where its phrases do not say, by how its id begins. */
function usualNeed(id: string): AskNeed | undefined {
  if (id === 'text.spell-check' || id === 'selection.selectAll') return undefined
  if (id.startsWith('text.')) return 'text'
  return /^(selection|arrange)\./.test(id) ? 'layer' : undefined
}

const PICK_HINTS: Record<AskNeed, keyof AskMessages> = {
  layer: 'pickLayer',
  layers: 'pickLayers',
  'three-layers': 'pickLayers',
  aligned: 'pickLayers',
  text: 'pickText',
  group: 'pickGroup',
  picture: 'pickPicture',
  frame: 'pickFrame',
  copy: 'pickCopy'
}

const PICK_ADVICE: Record<AskNeed, keyof AskMessages> = {
  layer: 'howPickLayer',
  layers: 'howPickLayers',
  'three-layers': 'howPickThree',
  aligned: 'howPickLayers',
  text: 'howPickText',
  group: 'howPickGroup',
  picture: 'howPickPicture',
  frame: 'howPickFrame',
  copy: 'howPickCopy'
}

export interface AskOptions {
  /** The palette's own groups of commands. */
  groups: MaybeRefOrGetter<CommandPaletteGroup[]>
  toolLabels: MaybeRefOrGetter<Record<Tool, string>>
  toolIcons: Record<Tool, Component>
}

/**
 * Answers questions typed into the command palette: which command, control, or tool the words
 * mean, and whether choosing it runs, shows the place, or needs something picked first. All of it
 * happens here in the app; nothing typed is sent or kept.
 */
export function useAsk({ groups, toolLabels, toolIcons }: AskOptions) {
  const store = useEditorStore()
  const ask = useMessages('ask')
  const panels = useMessages('panels')
  const simple = useSimpleMode()
  const simpleMessages = useMessages('simple')
  const styles = useMessages('panels/styles')
  const picture = useMessages('picture')
  const prototype = useMessages('prototype')
  const motion = useMessages('panels/motion')
  const { isMobile } = useViewportKind()

  const say = (message: keyof AskMessages): string => {
    const text = ask.value[message]
    return typeof text === 'string' ? text : ''
  }

  function explained(item: CommandPaletteItem, hint: string, advice: string): CommandPaletteItem {
    return { ...item, disabled: false, hint, onSelect: () => toast.info(advice) }
  }

  /** The item with what choosing it does; one that cannot be used now says what is missing. */
  function answer(
    item: CommandPaletteItem,
    { hint, edits }: { hint: string; edits: boolean }
  ): CommandPaletteItem {
    const need = PHRASES[item.id]?.needs ?? usualNeed(item.id)
    if ((edits || item.disabled) && need && !layersMayChange(store)) {
      return explained(item, ask.value.viewOnly, ask.value.viewOnlyHere)
    }
    // A command that knows itself that it can run needs no second opinion.
    if (need && item.disabled !== false && !isPicked(store, need)) {
      return explained(item, say(PICK_HINTS[need]), say(PICK_ADVICE[need]))
    }
    return item.disabled
      ? explained(item, ask.value.notNow, ask.value.notNowHere)
      : { ...item, hint }
  }

  function report(command: AskCommand, outcome: AskOutcome): void {
    if (outcome === 'done') return
    if (outcome === 'already') {
      toast.info(say(command.already))
      if (command.alreadyAt) void reveal(command.alreadyAt)
      return
    }
    const why: Record<Exclude<AskOutcome, 'done' | 'already'>, string> = {
      'nothing-picked': ask.value.howPickLayer,
      locked: ask.value.locked,
      'view-only': ask.value.viewOnlyHere,
      apart: ask.value.apart,
      unsuited: ask.value.unsuited
    }
    toast.info(why[outcome])
  }

  const commandItems = computed(() =>
    ASK_COMMANDS.map((command) =>
      answer(
        {
          id: command.id,
          label: say(command.label),
          description: say(command.about),
          icon: command.icon,
          onSelect: () =>
            void afterPaletteCloses(() =>
              report(command, command.run(store, say(command.label), ask.value.buttonName))
            )
        },
        { hint: ask.value.run, edits: true }
      )
    )
  )

  /** The titles the simple editor gives its sections in place of the full editor's. */
  const simpleTitles = computed<Partial<Record<keyof typeof SECTION_TABS, string>>>(() => ({
    appearance: simpleMessages.value.look,
    fill: simpleMessages.value.colour,
    position: simpleMessages.value.positionAndSize,
    stroke: simpleMessages.value.outline,
    typography: simpleMessages.value.text
  }))

  /** The simple editor has a layer's size beside its position. */
  function targetOf({ target }: AskPlace): RevealTarget {
    return simple.value && target.testId === 'layer-size'
      ? { section: 'position', testId: target.testId }
      : target
  }

  function whereIs(place: AskPlace): string {
    const { area } = place
    const target = targetOf(place)
    if (area === 'settings') return ask.value.inSettings
    if (area === 'left') return ask.value.onTheLeft
    if (area === 'prototype')
      return ask.value.inPrototype({ section: prototype.value.interactions })
    if (area === 'motion') return ask.value.inMotion({ section: motion.value.animations })
    const simpleTitle = simple.value && target.section && simpleTitles.value[target.section]
    if (simpleTitle) return ask.value.inPanel({ section: simpleTitle })
    const sections: Partial<Record<keyof typeof SECTION_TABS, string>> = {
      appearance: panels.value.appearance,
      constraints: panels.value.constraints,
      effects: panels.value.effects,
      export: panels.value.export,
      fill: panels.value.fill,
      layout: panels.value.layout,
      'layout-guides': panels.value.layoutGrids,
      page: panels.value.page,
      picture: picture.value.picture,
      position: panels.value.position,
      stroke: panels.value.stroke,
      styles: styles.value.localStyles,
      typography: panels.value.typography
    }
    return ask.value.inPanel({ section: (target.section && sections[target.section]) ?? '' })
  }

  async function lead(place: AskPlace): Promise<void> {
    if (place.emptySelection) store.clearSelection()
    if (place.settings) openSettingsDialog(place.settings)
    if (place.opens === 'pages') showPageList(store)
    if (!(await reveal(targetOf(place)))) toast.info(ask.value.notThere)
  }

  /** Shows the Share button where there is one to show, and opens its panel wherever it is. */
  async function openShare({ target }: AskPlace): Promise<void> {
    if (!isMobile.value) await reveal(target)
    sharePanelOpen.value = true
  }

  function placeItem(id: string, place: AskPlace): CommandPaletteItem {
    const item = {
      id,
      label: say(place.label),
      description: place.where ? say(place.where) : whereIs(place),
      icon: place.icon,
      onSelect: () =>
        void afterPaletteCloses(() => (place.opens === 'share' ? openShare : lead)(place))
    }
    return place.edits && !resolveEditorProfile(store.state).edits
      ? explained(item, ask.value.viewOnly, ask.value.viewOnlyHere)
      : answer(item, { hint: ask.value.show, edits: place.area === 'panel' })
  }

  /** Whether there is such a place: Home has only the settings, and a deck slides for pages. */
  function isThere({ area, opens }: AskPlace): boolean {
    if (area === 'settings') return true
    if (opens === 'pages' && resolveEditorProfile(store.state).filmstrip) return false
    return showsDocument()
  }

  const placeItems = computed(() =>
    Object.entries(PLACES)
      .filter(([, place]) => isThere(place))
      .map(([id, place]) => placeItem(id, place))
  )

  const toolItems = computed(() => {
    const labels = toValue(toolLabels)
    const tools = Object.keys(labels) as Tool[]
    return askedTools(store, tools).map((tool) =>
      answer(
        {
          id: toolAnswerId(tool),
          label: labels[tool],
          description: toolAdvice(tool, ask.value),
          icon: toolIcons[tool],
          onSelect: () => void afterPaletteCloses(() => store.setTool(tool))
        },
        { hint: ask.value.run, edits: false }
      )
    )
  })

  const items = computed(() => {
    const listed = toValue(groups).flatMap((group) => group.items)
    // A step to open, as the list of pages, and the pages themselves are found by name alone.
    const commands = listed
      .filter((item) => !item.children && !item.id.startsWith('page:'))
      .map((item) => {
        const { onSelect } = item
        const run =
          onSelect && WAITS_FOR_FOCUS.test(item.id)
            ? { ...item, onSelect: () => void afterPaletteCloses(onSelect) }
            : item
        return answer(run, { hint: ask.value.run, edits: false })
      })
    // Home and a New tab hold no layers to change and nothing to draw on.
    const onDocument = showsDocument() ? [...commandItems.value, ...toolItems.value] : []
    return new Map(
      [...onDocument, ...placeItems.value, ...commands].map((item) => [item.id, item] as const)
    )
  })

  /**
   * What the search is made from. Selecting a layer makes every item anew, but leaves this as it
   * was, and with it the search.
   */
  const entries = computed<AskEntry[]>((before) => {
    const now = [...items.value.values()].map(({ id, label, keywords = [] }) => ({
      id,
      label,
      says: [...(PHRASES[id]?.says ?? []), ...keywords],
      aboutApp: isAboutApp(id),
      onlyMakes: onlyMakes(id)
    }))
    return before && isEqual(before, now) ? before : now
  })
  const search = computed(() => createAskSearch(entries.value))

  /**
   * An answer that turns something on or off, going the way the question asks: what is that way
   * already stays so and says it. Typed by its own name it flips, as its menu item does.
   */
  function asked(
    item: CommandPaletteItem,
    query: string,
    words: readonly string[]
  ): CommandPaletteItem {
    // One that cannot run now has said what is missing instead.
    if (item.hint !== ask.value.run) return item
    const turned = switchOf(store, item, isMobile.value)
    if (!turned) return item
    const wanted =
      plainName(item.label) === plainName(query) && !isChoice(item.id)
        ? undefined
        : wantedOn(item.id, words, waysOf(words))
    const isNow = turned.isOn()
    const goal = wanted ?? !isNow
    const run = () => {
      if (turned.isOn() !== goal) turned.set(goal)
      else toast.info(alreadyThat(item, goal))
    }
    return {
      ...item,
      hint: item.checked === undefined || isChoice(item.id) ? item.hint : turnHint(goal, isNow),
      onSelect: WAITS_FOR_FOCUS.test(item.id) ? () => void afterPaletteCloses(run) : run
    }
  }

  function turnHint(goal: boolean, isNow: boolean | undefined): string {
    if (goal === isNow) return goal ? ask.value.onNow : ask.value.offNow
    return goal ? ask.value.turnOn : ask.value.turnOff
  }

  function alreadyThat({ id, checked }: CommandPaletteItem, on: boolean): string {
    if (id === 'view-pixel-grid' && on) return ask.value.gridIsOn
    if (checked === undefined || isChoice(id)) return ask.value.isThat
    return on ? ask.value.isOn : ask.value.isOff
  }

  const rank: CommandPaletteRank = (query, matches) => {
    const words = wordsOf(query)
    return rankAnswers(
      query,
      // The palette's own item, or the one that says what choosing it does.
      matches.map((item) => items.value.get(item.id) ?? item),
      {
        items: items.value,
        search: search.value,
        fallback: FALLBACK,
        headings: {
          best: ask.value.best,
          also: ask.value.also,
          closest: ask.value.closest,
          nothing: ask.value.nothing
        }
      }
    ).map((group) => ({ ...group, items: group.items.map((item) => asked(item, query, words)) }))
  }

  return {
    rank,
    items,
    placeholder: computed(() => ask.value.placeholder),
    examples: computed(() => ask.value.examples)
  }
}
