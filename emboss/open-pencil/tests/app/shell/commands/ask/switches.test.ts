import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

import { Window } from 'happy-dom'

import type { SceneNode } from '@open-pencil/scene-graph'
import { sleep } from '@open-pencil/std/timing'

import { propertiesTab } from '@/app/ai/chat/panel'
import { appPreferences } from '@/app/settings/preferences/store'
import { toast } from '@/app/shell/ui'

import { createEditorStore, layer, nodeOf, steps } from '#tests/helpers/ask/document'
import { openPalette } from '#tests/helpers/ask/palette'
import { clearToasts } from '#tests/helpers/toasts'

const told = () => toast.toasts.value.map(({ message }) => message)

let preferences: string
let shownTab: typeof propertiesTab.value
const dom = new Window()
const DOM_GLOBALS = ['document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement'] as const
const saved = DOM_GLOBALS.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
/** Longer than an answer waits for the palette to go, which it has here. */
const ANSWERED_MS = 20

// An answer that changes text asks the page what has the focus.
beforeAll(() => {
  for (const name of DOM_GLOBALS) {
    Object.defineProperty(globalThis, name, { configurable: true, value: Reflect.get(dom, name) })
  }
})
afterAll(async () => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else Reflect.deleteProperty(globalThis, name)
  }
  await dom.happyDOM.close()
})

beforeEach(() => {
  preferences = JSON.stringify(appPreferences.value)
  shownTab = propertiesTab.value
})
afterEach(() => {
  appPreferences.value = JSON.parse(preferences)
  propertiesTab.value = shownTab
  clearToasts()
})

function open(layers: Partial<SceneNode>[] = []) {
  const store = createEditorStore()
  const ids = layers.map((made, index) => layer(store, { x: index * 200, ...made }))
  store.select(ids)
  const palette = openPalette(store)
  const first = (said: string) => palette.answers(said)[0]
  return { ...palette, ids, first, choose: (said: string) => first(said).onSelect?.() }
}
type Opened = ReturnType<typeof open>

/** What each switch is, read from where the editor keeps it, with ways to ask for either. */
const SWITCHES: readonly {
  name: string
  isOn: (opened: Opened) => boolean | undefined
  on: string
  off: string
}[] = [
  {
    name: 'the panels',
    isOn: ({ store }) => store.state.showUI,
    on: 'show the menu, show the panels, where are the buttons, panel is gone, get the panels back, why are the panels not showing',
    off: 'hide the panels, full screen, only the drawing'
  },
  {
    name: 'the pixel grid',
    isOn: ({ store }) => store.state.showPixelGrid !== false,
    on: 'show the grid, turn on the grid, grid, why is there no grid, i cannot see the grid, why does it not show the grid',
    off: 'hide the grid, turn off the grid, remove the grid, no grid'
  },
  {
    name: 'guides',
    isOn: ({ store }) => store.state.showGuides !== false,
    on: 'show guides, guides',
    off: 'hide guides, remove guides'
  },
  {
    name: 'comments',
    isOn: () => appPreferences.value.comments.showOnCanvas,
    on: 'show comments',
    off: 'hide comments'
  },
  {
    name: 'the minimap',
    isOn: () => appPreferences.value.navigation.showMinimap,
    on: 'show the minimap, small map, turn on the minimap',
    off: 'hide the minimap, turn off the minimap'
  },
  {
    name: 'rulers',
    isOn: ({ store }) => store.state.showRulers,
    on: 'show rulers, show a ruler, turn on the rulers',
    off: 'hide the rulers, turn the rulers off'
  },
  {
    name: 'snapping',
    isOn: ({ store }) => store.state.snappingPreferences.objects,
    on: 'snap to things, magnet, turn on snapping, why does it not snap to things, it does not snap',
    off: 'stop snapping, jumps when i move, turn off snapping'
  },
  {
    name: 'spell check',
    isOn: ({ items }) => items.value.get('text.spell-check')?.checked,
    on: 'check spelling, check my spelling, why does it not check my spelling',
    off: 'red lines under words, turn off spell check'
  },
  {
    name: 'simple mode',
    isOn: () => appPreferences.value.editor.mode === 'simple',
    on: 'too many buttons, simple mode please, too complicated, hide the extra tools',
    off: 'turn off simple mode, leave simple mode'
  },
  {
    name: 'the chat',
    isOn: () => propertiesTab.value === 'ai',
    on: 'ask claude, help me design, chat',
    off: 'hide the chat'
  }
]

describe.each(SWITCHES)('$name', ({ isOn, on, off }) => {
  const cases = [
    ...on.split(', ').map((said) => [said, true] as const),
    ...off.split(', ').map((said) => [said, false] as const)
  ]
  test.each(cases)('"%s" leaves it on: %s, however it was', (said, wanted) => {
    const opened = open()
    for (let asked = 0; asked < 2; asked++) {
      opened.choose(said)
      expect(isOn(opened)).toBe(wanted)
    }
    // Set the other way by its own menu item, it follows the question again.
    const { id } = opened.first(said)
    opened.groups.value
      .flatMap(({ items }) => items)
      .find((item) => item.id === id)
      ?.onSelect?.()
    expect(isOn(opened)).toBe(!wanted)
    opened.choose(said)
    expect(isOn(opened)).toBe(wanted)
  })
})

describe('what a switch says', () => {
  test('is which way it goes, or that it is so already', () => {
    const { first, choose, store } = open()
    store.state.showRulers = false
    expect(first('show rulers').hint).toBe('Turn on')
    expect(first('hide the rulers').hint).toBe('Off already')
    choose('hide the rulers')
    expect(told()).toEqual(['That is off already.'])
    store.state.showRulers = true
    expect(first('show rulers').hint).toBe('On already')
    expect(first('hide the rulers').hint).toBe('Turn off')
  })

  test('is where to look for a grid that is on but does not show', () => {
    open().choose('show the grid')
    expect(told()).toEqual(['The pixel grid is on already. It shows when you zoom in a lot.'])
  })

  test('typed by its own name it flips, as the menu does', () => {
    const { choose, store } = open()
    const before = store.state.showRulers
    choose('Rulers')
    expect(store.state.showRulers).toBe(!before)
    choose('Rulers')
    expect(store.state.showRulers).toBe(before)
  })
})

describe('saving by itself', () => {
  /** A design on disk, for which the palette has the switch. */
  function onDisk(enabled: boolean) {
    const store = createEditorStore()
    store.state.autosaveEnabled = enabled
    const asked: boolean[] = []
    const setAutosave = (value: boolean) => {
      asked.push(value)
      store.state.autosaveEnabled = value
    }
    Object.assign(store, { setAutosave })
    const item = () => ({
      id: 'autosave',
      label: 'Auto-save to local file',
      checked: store.state.autosaveEnabled,
      onSelect: () => setAutosave(!store.state.autosaveEnabled)
    })
    const palette = openPalette(store, [{ id: 'disk', items: [item()] }])
    return { asked, first: (said: string) => palette.answers(said)[0] }
  }

  test.each([
    'save automatically',
    'autosave',
    'save by itself',
    'auto-save',
    'auto save',
    'turn on auto save',
    'turn auto save on',
    'why does it not save by itself',
    'why doesn’t it save by itself',
    'why is it not saving automatically',
    'why won’t it save automatically',
    'it does not save by itself',
    'it isn’t saving automatically',
    'it never saves by itself',
    'autosave is off',
    'why is autosave off',
    'autosave is not on',
    'autosave is not working',
    'why did autosave stop working'
  ])('"%s" never turns it off', (said) => {
    const { asked, first } = onDisk(true)
    expect(first(said)).toMatchObject({ id: 'autosave', hint: 'On already' })
    first(said).onSelect?.()
    expect(asked).toEqual([])
  })

  test('it is turned on by asking, and off only by asking for that', () => {
    const off = onDisk(false)
    off.first('save automatically').onSelect?.()
    expect(off.asked).toEqual([true])
  })

  test.each([
    'stop saving by itself',
    'do not save automatically',
    'don’t save by itself',
    'never save automatically',
    'turn off auto save',
    'turn auto save off',
    'disable autosave',
    'no autosave',
    'I don’t want it to save by itself',
    'make sure it does not save by itself',
    'make it not save automatically',
    'why can I not turn off autosave',
    'stop autosaving'
  ])('"%s" turns it off', (said) => {
    const { asked, first } = onDisk(true)
    expect(first(said)).toMatchObject({ id: 'autosave' })
    first(said).onSelect?.()
    expect(asked).toEqual([false])
  })
})

describe('the picked layers', () => {
  const locked = ({ store, ids }: Opened) => ids.map((id) => nodeOf(store, id).locked)
  const visible = ({ store, ids }: Opened) => ids.map((id) => nodeOf(store, id).visible)

  test.each([
    ['lock this', true],
    ['stop it moving', true],
    ['keep in place', true],
    ['unlock this', false],
    ['cannot move this', false],
    ['stop it being locked', false]
  ])('"%s" locks them: %s, one locked before among them', (said, wanted) => {
    const opened = open([{ locked: true }, {}])
    expect(steps(opened.store, () => opened.choose(said))).toMatchObject({
      changed: true,
      undone: true,
      redone: true
    })
    expect(locked(opened)).toEqual([wanted, wanted])
    opened.choose(said)
    expect(locked(opened)).toEqual([wanted, wanted])
    expect(told()).toEqual(['It is like that already.'])
  })

  test.each([
    ['hide this layer', false],
    ['make it invisible', false],
    ['show this layer again', true]
  ])('"%s" shows them: %s, one hidden before among them', (said, wanted) => {
    const opened = open([{ visible: false }, {}])
    expect(steps(opened.store, () => opened.choose(said))).toMatchObject({
      changed: true,
      undone: true,
      redone: true
    })
    expect(visible(opened)).toEqual([wanted, wanted])
    opened.choose(said)
    expect(visible(opened)).toEqual([wanted, wanted])
  })

  test.each([
    ['make it bold', [700, 400], 700],
    ['make it bold', [700, 700], 700],
    ['not bold', [700, 400], 400],
    ['not bold', [400, 400], 400]
  ])('"%s" over weights %p makes them %p', async (said, weights, wanted) => {
    const opened = open(
      weights.map((fontWeight) => ({ type: 'TEXT' as const, text: 'Hi', fontWeight }))
    )
    const { store, ids } = opened
    const weightsNow = () => ids.map((id) => nodeOf(store, id).fontWeight)
    opened.choose(said)
    await sleep(ANSWERED_MS)
    expect(weightsNow()).toEqual([wanted, wanted])
    const already = weights.every((weight) => weight === wanted)
    expect(told()).toEqual(already ? ['It is like that already.'] : [])
    expect(store.undo.canUndo).toBe(!already)
    store.undoAction()
    expect(weightsNow()).toEqual(weights)
  })

  test('"underline this" never takes an underline away', async () => {
    const opened = open([{ type: 'TEXT', text: 'Hi', textDecoration: 'UNDERLINE' }])
    opened.choose('underline this')
    await sleep(ANSWERED_MS)
    expect(nodeOf(opened.store, opened.ids[0]).textDecoration).toBe('UNDERLINE')
  })

  test('stay as they are in a view-only document', () => {
    const opened = open([{ locked: true }])
    opened.store.setReadOnly(true)
    expect(opened.first('unlock this').hint).toBe('View only')
    opened.choose('unlock this')
    expect(locked(opened)).toEqual([true])
  })
})
