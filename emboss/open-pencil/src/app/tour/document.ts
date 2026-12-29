import type { Fill, SceneGraph } from '@open-pencil/scene-graph'
import { parseColor } from '@open-pencil/scene-graph/color'

import { emptyDocumentGraph } from '@/app/tabs'

/** The layers the tour is about, by id. */
export interface PracticeLayers {
  screen: string
  title: string
  ball: string
  button: string
  /** The word on the button. */
  word: string
}

/** What the layers are called and say, in the interface's language. */
export interface PracticeWords {
  screen: string
  hello: string
  ball: string
  button: string
  buttonWord: string
}

/** What the full editor's Export button saves; the simple one saves a picture without it. */
export const AS_PICTURE = [{ scale: 1, format: 'png' as const }]

const SCREEN = { width: 320, height: 440 }
const INK = '#1f2937'
const CORAL = '#f97360'
const BLUE = '#1d4ed8'

function paint(color: string): Fill {
  return { type: 'SOLID', color: parseColor(color), opacity: 1, visible: true }
}

/**
 * The tour's own document: a small screen with a word, a ball, and a button. It is made here
 * rather than read from a file, so the tour works without a network connection and starts with
 * nothing to undo.
 */
export function practiceDocument(words: PracticeWords): {
  graph: SceneGraph
  layers: PracticeLayers
} {
  const graph = emptyDocumentGraph('design')
  const [page] = graph.getPages()
  const screen = graph.createNode('FRAME', page.id, {
    name: words.screen,
    ...SCREEN,
    cornerRadius: 24,
    clipsContent: true,
    fills: [paint('#ffffff')]
  })
  const title = graph.createNode('TEXT', screen.id, {
    name: words.hello,
    text: words.hello,
    x: 24,
    y: 56,
    width: SCREEN.width - 48,
    height: 44,
    fontSize: 36,
    fontWeight: 700,
    textAlignHorizontal: 'CENTER',
    textAutoResize: 'HEIGHT',
    fills: [paint(INK)]
  })
  const ball = graph.createNode('ELLIPSE', screen.id, {
    name: words.ball,
    x: 112,
    y: 168,
    width: 96,
    height: 96,
    fills: [paint(CORAL)]
  })
  const button = graph.createNode('FRAME', screen.id, {
    name: words.button,
    x: 72,
    y: 344,
    width: 176,
    height: 48,
    cornerRadius: 24,
    fills: [paint(BLUE)],
    layoutMode: 'HORIZONTAL',
    primaryAxisSizing: 'FIXED',
    counterAxisSizing: 'FIXED',
    primaryAxisAlign: 'CENTER',
    counterAxisAlign: 'CENTER'
  })
  const word = graph.createNode('TEXT', button.id, {
    name: words.buttonWord,
    text: words.buttonWord,
    x: 66,
    y: 14,
    width: 44,
    height: 20,
    fontSize: 16,
    fontWeight: 600,
    textAutoResize: 'WIDTH_AND_HEIGHT',
    fills: [paint('#ffffff')]
  })
  return {
    graph,
    layers: { screen: screen.id, title: title.id, ball: ball.id, button: button.id, word: word.id }
  }
}
