import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import { easingPreset } from '@open-pencil/scene-graph/variables'

import { solid } from './awkward'

const BLUE = solid({ r: 0.2, g: 0.4, b: 0.9, a: 1 })
const LIGHT = solid({ r: 0.4, g: 0.6, b: 1, a: 1 })
const DARK = solid({ r: 0.1, g: 0.2, b: 0.5, a: 1 })
const GREY = solid({ r: 0.5, g: 0.5, b: 0.5, a: 1 })
const WHITE = solid({ r: 1, g: 1, b: 1, a: 1 })

/** A shop screen with a button in four looks, a sign that floats, and a title that fades in. */
export function movingShop() {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const set = graph.createNode('COMPONENT_SET', page, {
    name: 'Buy button',
    x: 2000,
    width: 300,
    height: 500,
    componentPropertyDefinitions: [
      {
        id: 'state',
        name: 'State',
        type: 'VARIANT',
        defaultValue: 'Default',
        variantOptions: ['Default', 'Hover', 'Pressed', 'Locked']
      }
    ]
  })
  const variant = (State: string, y: number, fields: Partial<SceneNode>, label: string) => {
    const node = graph.createNode('COMPONENT', set.id, {
      name: `State=${State}`,
      componentPropertyValues: { State },
      y,
      width: 200,
      height: 60,
      cornerRadius: 12,
      ...fields
    })
    graph.createNode('TEXT', node.id, {
      name: 'Label',
      text: label,
      fontFamily: 'Montserrat',
      fontSize: 24,
      fills: [WHITE],
      x: 20,
      y: 15,
      width: 160,
      height: 30,
      textAutoResize: 'NONE'
    })
    return node
  }
  const rest = variant('Default', 0, { fills: [BLUE] }, 'Buy')
  const hover = variant('Hover', 100, { fills: [LIGHT] }, 'Buy')
  graph.updateNode(hover.id, {
    strokes: [{ ...WHITE, type: 'SOLID', weight: 3, align: 'INSIDE' }]
  })
  variant('Pressed', 200, { fills: [DARK] }, 'Buy')
  const locked = variant('Locked', 300, { fills: [GREY] }, 'Locked')
  graph.createNode('RECTANGLE', locked.id, {
    name: 'Bar',
    x: 0,
    y: 28,
    width: 200,
    height: 4,
    fills: [WHITE]
  })
  const screen = graph.createNode('FRAME', page, {
    name: 'Shop',
    width: 800,
    height: 400,
    fills: [solid({ r: 0.1, g: 0.1, b: 0.12, a: 1 })],
    timeline: { duration: 2, autoplay: true, loop: true, muted: false }
  })
  const button = graph.createInstance(rest.id, screen.id, { name: 'Buy', x: 300, y: 300 })
  if (!button) throw new Error('The button could not be placed')
  const sign = graph.createNode('FRAME', screen.id, {
    name: 'Sign',
    x: 100,
    y: 100,
    width: 160,
    height: 80,
    fills: [BLUE],
    keyframeTracks: {
      'motion/translationY': {
        operation: 'SET',
        keyframes: [
          { time: 0, value: { type: 'FLOAT', value: 0 }, easing: easingPreset('LINEAR') },
          { time: 1, value: { type: 'FLOAT', value: -20 }, easing: easingPreset('INOUT_CUBIC') },
          { time: 2, value: { type: 'FLOAT', value: 0 }, easing: easingPreset('INOUT_CUBIC') }
        ]
      },
      'motion/scale': {
        operation: 'SET',
        keyframes: [
          {
            time: 0,
            value: { type: 'VECTOR', value: { x: 1, y: 1 } },
            easing: easingPreset('LINEAR')
          },
          {
            time: 2,
            value: { type: 'VECTOR', value: { x: 1.5, y: 1.5 } },
            easing: easingPreset('SPRING_PRESET_TWO')
          }
        ]
      }
    }
  })
  const title = graph.createNode('RECTANGLE', screen.id, {
    name: 'Banner',
    x: 300,
    y: 20,
    width: 200,
    height: 50,
    fills: [WHITE],
    keyframeTracks: {
      opacity: {
        operation: 'SET',
        keyframes: [
          { time: 0, value: { type: 'FLOAT', value: 0 }, easing: easingPreset('LINEAR') },
          { time: 0.5, value: { type: 'FLOAT', value: 1 }, easing: easingPreset('OUT_CUBIC') }
        ]
      },
      width: {
        operation: 'SET',
        keyframes: [{ time: 0, value: { type: 'FLOAT', value: 20 }, easing: easingPreset('HOLD') }]
      }
    }
  })
  return { graph, screen, button, sign, title, set }
}
