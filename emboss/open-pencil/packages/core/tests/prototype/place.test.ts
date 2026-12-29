import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import { DEFAULT_OVERLAY, defaultPrototypeTransition } from '@open-pencil/scene-graph/prototype'
import { expectDefined } from '@open-pencil/test-support/assert'

import { createPrototypePlayer, placeScreen, visibleScreen } from '#core/prototype'

const WINDOW = { width: 800, height: 600 }

describe('placing a screen in the window', () => {
  test('a screen keeps its size or is scaled down to fit, and is never scaled up', () => {
    expect(placeScreen({ width: 400, height: 300 }, WINDOW)).toEqual({ x: 200, y: 150, scale: 1 })
    expect(visibleScreen({ width: 1600, height: 900 }, WINDOW)).toEqual({
      width: 1600,
      height: 900
    })
    expect(placeScreen({ width: 1600, height: 900 }, WINDOW).scale).toBe(0.5)
  })

  test('a long screen fits the width and shows from its top', () => {
    const shown = visibleScreen({ width: 1600, height: 5000 }, WINDOW)
    expect(shown).toEqual({ width: 1600, height: 1200 })
    expect(placeScreen(shown, WINDOW)).toEqual({ x: 0, y: 0, scale: 0.5 })
  })

  test('a long screen scrolls to its end, keeps fixed layers, and centers overlays in the window', () => {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const home = graph.createNode('FRAME', page, { width: 800, height: 3000 }).id
    const menu = graph.createNode('FRAME', page, { x: 2000, width: 200, height: 200 }).id
    graph.updateNode(menu, { overlaySettings: DEFAULT_OVERLAY })
    const button = graph.createNode('RECTANGLE', home, {
      y: 2900,
      width: 100,
      height: 100,
      interactions: [
        {
          id: 'open',
          trigger: { type: 'ON_CLICK' },
          actions: [
            {
              type: 'NODE',
              targetId: menu,
              navigation: 'OVERLAY',
              transition: { ...defaultPrototypeTransition(), style: 'NONE' }
            }
          ]
        }
      ]
    }).id
    const bar = graph.createNode('RECTANGLE', home, {
      width: 800,
      height: 50,
      scrollBehavior: 'FIXED'
    }).id
    const player = createPrototypePlayer(graph, home, {
      screens: [home],
      openLink: () => undefined,
      visible: (screen) => visibleScreen(screen, WINDOW)
    })
    expect(player.scrollAt({ x: 10, y: 100 }, { x: 0, y: 9000 })).toBe(true)
    const [surface] = player.sceneAt(0).surfaces
    expect(surface.stage).toEqual(WINDOW)
    expect(expectDefined(surface.layers.get(button)).y).toBe(-2400)
    expect(surface.layers.has(bar)).toBe(false)
    player.pointerDown({ x: 50, y: 550 }, 1)
    expect(player.pointerUp({ x: 50, y: 550 }, 1)).toBe('played')
    expect(player.sceneAt(1).surfaces[1].at).toEqual({ x: 300, y: 200 })
  })
})
