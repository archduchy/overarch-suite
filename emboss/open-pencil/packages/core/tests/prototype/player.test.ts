import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import {
  DEFAULT_OVERLAY,
  defaultPrototypeTransition,
  type PrototypeAction,
  type PrototypeInteraction,
  type PrototypeLink,
  type PrototypeTransition
} from '@open-pencil/scene-graph/prototype'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createPrototypePlayer } from '#core/prototype'

const instant: PrototypeTransition = { ...defaultPrototypeTransition(), style: 'NONE' }
const dissolve: PrototypeTransition = {
  ...instant,
  style: 'DISSOLVE',
  duration: 1,
  easing: { easing: 'LINEAR' }
}

/** Two 100 × 200 screens and a 40 × 40 menu; Home has a button at its top left. */
function setup() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const frame = (name: string, x: number, width = 100, height = 200) =>
    graph.createNode('FRAME', page, { name, x, width, height }).id
  const home = frame('Home', 1000)
  const detail = frame('Detail', 2000)
  const menu = frame('Menu', 3000, 40, 40)
  const button = graph.createNode('RECTANGLE', home, { x: 10, y: 10, width: 20, height: 20 }).id
  const links: string[] = []
  const asked: boolean[] = []
  let made = 0
  const on = (
    id: string,
    trigger: PrototypeInteraction['trigger'],
    ...actions: PrototypeAction[]
  ) => {
    const node = expectDefined(graph.getNode(id))
    const interaction = { id: `i${made++}`, trigger, actions }
    graph.updateNode(id, { interactions: [...node.interactions, interaction] })
  }
  const play = (screens = [home, detail]) => {
    const player = createPrototypePlayer(graph, home, {
      screens,
      openLink: (url, _newTab, byHand) => {
        links.push(url)
        asked.push(byHand)
      }
    })
    const click = (x: number, y: number, now: number) => {
      player.pointerDown({ x, y }, now)
      return player.pointerUp({ x, y }, now)
    }
    return { player, click }
  }
  return { graph, home, detail, menu, button, links, asked, on, play }
}

const go = (targetId: string, change: Partial<PrototypeLink> = {}): PrototypeLink => ({
  type: 'NODE',
  targetId,
  navigation: 'NAVIGATE',
  transition: instant,
  ...change
})
const update = (graph: SceneGraph, id: string, change: Partial<SceneNode>) =>
  graph.updateNode(id, change)

describe('prototype player', () => {
  test('a click on a linked layer goes to its screen, Back returns, a click beside it misses', () => {
    const { home, detail, button, on, play } = setup()
    on(button, { type: 'ON_CLICK' }, go(detail))
    on(detail, { type: 'ON_CLICK' }, { type: 'BACK' })
    const { player, click } = play()
    expect(click(80, 80, 1)).toBe('missed')
    expect(player.hotspots()).toEqual([
      { id: button, rect: { x: 10, y: 10, width: 20, height: 20 } }
    ])
    expect(player.clickable({ x: 15, y: 15 })).toBe(true)
    expect(click(15, 15, 2)).toBe('played')
    expect(player.screenId).toBe(detail)
    click(50, 50, 3)
    expect(player.screenId).toBe(home)
    expect(player.back(4)).toBe(false)
  })

  test('a transition fades the next screen in over the last and ends', () => {
    const { home, detail, button, on, play } = setup()
    on(button, { type: 'ON_CLICK' }, go(detail, { transition: dissolve }))
    const { player, click } = play()
    click(15, 15, 10)
    const middle = player.sceneAt(10.5).surfaces
    expect(middle.map(({ id }) => id)).toEqual([home, detail])
    expect(middle[1].frame.opacity).toBeCloseTo(0.5)
    expect(player.animating(10.5)).toBe(true)
    player.tick(11)
    expect(player.animating(11)).toBe(false)
    expect(player.sceneAt(11).surfaces.map(({ id }) => id)).toEqual([detail])
  })

  test('going back plays the transition backwards', () => {
    const { home, detail, button, on, play } = setup()
    const push: PrototypeTransition = { ...dissolve, style: 'PUSH_FROM_RIGHT' }
    on(button, { type: 'ON_CLICK' }, go(detail, { transition: push }))
    const { player, click } = play()
    click(15, 15, 10)
    const x = (id: string, now: number) =>
      player.sceneAt(now).surfaces.find((surface) => surface.id === id)?.frame.x
    expect(x(detail, 10.25)).toBeCloseTo(0.75)
    player.tick(11)
    player.back(20)
    expect(x(detail, 20.75)).toBeCloseTo(0.75)
    expect(x(home, 20.75)).toBeCloseTo(-0.25)
  })

  test('an overlay opens where its settings say, covers the screen, and closes on a click outside', () => {
    const { graph, home, detail, menu, button, on, play } = setup()
    update(graph, menu, {
      overlaySettings: {
        ...DEFAULT_OVERLAY,
        position: 'BOTTOM_RIGHT',
        closeOnClickOutside: true,
        background: { r: 0, g: 0, b: 0, a: 0.25 }
      }
    })
    on(button, { type: 'ON_CLICK' }, go(menu, { navigation: 'OVERLAY' }))
    on(menu, { type: 'ON_CLICK' }, go(detail))
    const { player, click } = play()
    click(15, 15, 1)
    expect(player.overlayIds).toEqual([menu])
    const [, overlay] = player.sceneAt(2).surfaces
    expect(overlay).toMatchObject({ id: menu, at: { x: 60, y: 160 }, backdrop: { a: 0.25 } })
    expect(player.clickable({ x: 15, y: 15 })).toBe(false)
    expect(click(15, 15, 3)).toBe('played')
    expect(player.overlayIds).toEqual([])
    expect(player.screenId).toBe(home)
    click(15, 15, 4)
    click(70, 170, 5)
    expect(player.screenId).toBe(detail)
    expect(player.overlayIds).toEqual([])
    player.back(6)
    expect(player.overlayIds).toEqual([menu])
  })

  test('swapping replaces an overlay, and closing shows the screen under it', () => {
    const { graph, home, menu, button, on, play } = setup()
    const page = graph.getPages()[0].id
    const other = graph.createNode('FRAME', page, { x: 4000, width: 40, height: 40 }).id
    on(button, { type: 'ON_CLICK' }, go(menu, { navigation: 'OVERLAY' }))
    on(menu, { type: 'ON_CLICK' }, go(other, { navigation: 'SWAP' }))
    on(other, { type: 'ON_CLICK' }, { type: 'CLOSE' })
    const { player, click } = play()
    click(15, 15, 1)
    click(50, 100, 2)
    expect(player.overlayIds).toEqual([other])
    click(50, 100, 3)
    expect(player.overlayIds).toEqual([])
    expect(player.screenId).toBe(home)
  })

  test('hovering shows a screen only while the pointer stays', () => {
    const { home, detail, button, on, play } = setup()
    on(button, { type: 'ON_HOVER' }, go(detail))
    const { player } = play()
    player.pointerMove({ x: 15, y: 15 }, 1)
    expect(player.screenId).toBe(detail)
    player.pointerMove({ x: 20, y: 20 }, 2)
    expect(player.screenId).toBe(detail)
    player.pointerMove({ x: 90, y: 90 }, 3)
    expect(player.screenId).toBe(home)
    expect(player.back(4)).toBe(false)
  })

  test('pressing shows a screen until the pointer lets go', () => {
    const { home, detail, button, on, play } = setup()
    on(button, { type: 'ON_PRESS' }, go(detail))
    const { player } = play()
    player.pointerDown({ x: 15, y: 15 }, 1)
    expect(player.screenId).toBe(detail)
    player.pointerUp({ x: 15, y: 15 }, 2)
    expect(player.screenId).toBe(home)
  })

  test('entering waits out its delay, and leaving first calls it off', () => {
    const { home, detail, button, on, play } = setup()
    on(button, { type: 'MOUSE_ENTER', delay: 1 }, go(detail))
    const { player } = play()
    player.pointerMove({ x: 15, y: 15 }, 1)
    player.pointerMove({ x: 90, y: 90 }, 1.5)
    player.tick(3)
    expect(player.screenId).toBe(home)
    player.pointerMove({ x: 15, y: 15 }, 4)
    expect(player.dueAt()).toBe(5)
    player.tick(5)
    expect(player.screenId).toBe(detail)
  })

  test('After delay counts from when the screen had come on, and again on returning', () => {
    const { home, detail, button, on, play } = setup()
    on(button, { type: 'ON_CLICK' }, go(detail, { transition: dissolve }))
    on(detail, { type: 'AFTER_TIMEOUT', delay: 2 }, { type: 'BACK' })
    const { player, click } = play()
    expect(player.dueAt()).toBeNull()
    click(15, 15, 10)
    expect(player.dueAt()).toBe(13)
    player.tick(13)
    expect(player.screenId).toBe(home)
    player.tick(14)
    click(15, 15, 20)
    expect(player.dueAt()).toBe(23)
  })

  test('keys run the interaction with the same keys, and links open', () => {
    const { detail, button, home, links, on, play } = setup()
    on(button, { type: 'ON_KEY_DOWN', keyCodes: [17, 75] }, go(detail))
    on(home, { type: 'ON_KEY_DOWN', keyCodes: [79] }, { type: 'URL', url: 'https://example.com' })
    const { player } = play()
    expect(player.key([75], 1)).toBe(false)
    expect(player.key([79], 2)).toBe(true)
    expect(links).toEqual(['https://example.com'])
    expect(player.key([75, 17], 3)).toBe(true)
    expect(player.screenId).toBe(detail)
  })

  test('a link says whether someone pressed for it', () => {
    const { button, home, on, play, asked } = setup()
    const link = { type: 'URL' as const, url: 'https://example.com' }
    on(home, { type: 'AFTER_TIMEOUT', delay: 1 }, link)
    on(button, { type: 'MOUSE_ENTER' }, link)
    on(button, { type: 'ON_CLICK' }, link)
    const { player, click } = play()
    player.tick(1)
    expect(asked).toEqual([false])
    player.pointerMove({ x: 15, y: 15 }, 2)
    expect(asked).toEqual([false, false])
    click(15, 15, 3)
    expect(asked).toEqual([false, false, true])
  })

  test('a frame scrolls as far as its content goes, taking its layers but fixed ones along', () => {
    const { graph, home, detail, button, on, play } = setup()
    update(graph, home, { scrollDirection: 'VERTICAL' })
    const header = graph.createNode('RECTANGLE', home, {
      y: 0,
      x: 50,
      width: 50,
      height: 20,
      scrollBehavior: 'FIXED'
    }).id
    const low = graph.createNode('RECTANGLE', home, { y: 480, width: 100, height: 20 }).id
    on(low, { type: 'ON_CLICK' }, go(detail))
    const { player, click } = play()
    expect(player.scrollAt({ x: 50, y: 100 }, { x: 0, y: 1000 })).toBe(true)
    expect(player.scrollAt({ x: 50, y: 100 }, { x: 0, y: 1000 })).toBe(false)
    const { layers } = player.sceneAt(1).surfaces[0]
    expect(layers.get(low)).toMatchObject({ x: 0, y: -300 })
    expect(layers.get(button)).toMatchObject({ y: -300 })
    expect(layers.has(header)).toBe(false)
    click(50, 190, 2)
    expect(player.screenId).toBe(detail)
  })

  test('a layer kept in place is clicked over the content scrolled under it', () => {
    const { graph, home, detail, menu, on, play } = setup()
    update(graph, home, { scrollDirection: 'VERTICAL' })
    const box = { width: 100, height: 40 }
    const header = graph.createNode('RECTANGLE', home, { ...box, scrollBehavior: 'FIXED' }).id
    const row = graph.createNode('RECTANGLE', home, { ...box, y: 300 }).id
    graph.createNode('RECTANGLE', home, { ...box, y: 460 })
    on(header, { type: 'ON_CLICK' }, go(detail))
    on(row, { type: 'ON_CLICK' }, go(menu))
    const { player, click } = play()
    player.scrollAt({ x: 50, y: 100 }, { x: 0, y: 1000 })
    click(50, 20, 1)
    expect(player.screenId).toBe(detail)
  })

  test('Scroll to moves the frame to the layer over time', () => {
    const { graph, home, button, on, play } = setup()
    update(graph, home, { scrollDirection: 'VERTICAL' })
    const low = graph.createNode('RECTANGLE', home, { y: 300, width: 10, height: 300 }).id
    on(button, { type: 'ON_CLICK' }, go(low, { navigation: 'SCROLL_TO', transition: dissolve }))
    const { player, click } = play()
    click(15, 15, 10)
    const top = (now: number) => player.sceneAt(now).surfaces[0].layers.get(low)?.y
    expect(top(10.5)).toBeCloseTo(-150)
    player.tick(11)
    expect(top(12)).toBeCloseTo(-300)
    expect(player.animating(12)).toBe(false)
  })

  test('Smart animate moves the layers of the same name and fades the others', () => {
    const { graph, detail, button, on, play } = setup()
    update(graph, button, { name: 'Card' })
    const card = graph.createNode('RECTANGLE', detail, {
      name: 'Card',
      x: 50,
      y: 110,
      width: 40,
      height: 20
    }).id
    const extra = graph.createNode('RECTANGLE', detail, { name: 'Extra' }).id
    on(
      button,
      { type: 'ON_CLICK' },
      go(detail, { transition: { ...dissolve, style: 'SMART_ANIMATE' } })
    )
    const { player, click } = play()
    click(15, 15, 10)
    const surface = expectDefined(player.sceneAt(10.5).surfaces.find(({ id }) => id === detail))
    const drawn = expectDefined(surface.motion?.get(card))
    expect(drawn.fields).toMatchObject({ x: 30, y: 60, width: 30 })
    expect(surface.layers.get(extra)?.opacity).toBeCloseTo(0.5)
    player.tick(11)
    expect(player.sceneAt(11).surfaces.map(({ id }) => id)).toEqual([detail])
  })

  /** A Button set with Default, Hover and Pressed variants, and an instance on Home. */
  function withVariants() {
    const made = setup()
    const { graph, home } = made
    const page = graph.getPages()[0].id
    const set = graph.createNode('COMPONENT_SET', page, { name: 'Button', x: 5000 }).id
    const variant = (name: string, width: number) => {
      const id = graph.createNode('COMPONENT', set, { name: `State=${name}`, width, height: 20 }).id
      graph.createNode('RECTANGLE', id, { name: 'Body', width, height: 20 })
      return id
    }
    const variants = { rest: variant('Default', 40), hover: variant('Hover', 60) }
    const place = () =>
      expectDefined(graph.createInstance(variants.rest, home, { x: 0, y: 100 })).id
    return { ...made, ...variants, place }
  }

  test('hovering changes an instance to another variant and back, leaving the document alone', () => {
    const { graph, home, rest, hover, on, play, place, detail } = withVariants()
    const swap = { ...dissolve, style: 'SMART_ANIMATE' as const }
    on(rest, { type: 'ON_HOVER' }, go(hover, { navigation: 'CHANGE_TO', transition: swap }))
    on(hover, { type: 'ON_CLICK' }, go(detail))
    const instance = place()
    const { player, click } = play()
    player.pointerMove({ x: 10, y: 110 }, 1)
    expect(player.screenId).toBe(home)
    const widthAt = (now: number) => {
      const [surface] = player.sceneAt(now).surfaces
      const fields = surface.motion?.get(instance)?.fields
      return fields?.width ?? surface.graph.getNode(instance)?.width
    }
    expect(widthAt(1.5)).toBeCloseTo(50)
    player.tick(2)
    expect(widthAt(3)).toBe(60)
    expect(graph.getNode(instance)).toMatchObject({ componentId: rest, width: 40 })
    player.pointerMove({ x: 10, y: 10 }, 4)
    player.tick(6)
    expect(widthAt(6)).toBe(40)
    player.pointerMove({ x: 10, y: 110 }, 7)
    player.tick(9)
    click(10, 110, 9)
    expect(player.screenId).toBe(detail)
    player.back(10)
    expect(widthAt(11)).toBe(40)
  })

  test('variants change by themselves after a delay, and entering and leaving change them', () => {
    const { rest, hover, on, play, place } = withVariants()
    on(rest, { type: 'AFTER_TIMEOUT', delay: 1 }, go(hover, { navigation: 'CHANGE_TO' }))
    on(hover, { type: 'AFTER_TIMEOUT', delay: 2 }, go(rest, { navigation: 'CHANGE_TO' }))
    const instance = place()
    const { player } = play()
    const shown = () => player.sceneAt(0).surfaces[0].graph.getNode(instance)?.componentId
    expect(player.dueAt()).toBe(1)
    player.tick(1)
    expect(shown()).toBe(hover)
    expect(player.dueAt()).toBe(3)
    player.tick(3)
    expect(shown()).toBe(rest)
    expect(player.dueAt()).toBe(4)
  })

  test('the arrows step through the screens, and restarting starts over', () => {
    const { home, detail, play } = setup()
    const { player } = play()
    expect(player.step(-1, 1)).toBe(false)
    expect(player.step(1, 1)).toBe(true)
    expect(player.screenId).toBe(detail)
    expect(player.step(1, 2)).toBe(false)
    player.restart(3)
    expect(player.screenId).toBe(home)
  })
})
