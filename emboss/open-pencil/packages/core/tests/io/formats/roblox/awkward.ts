import type { CanvasKit } from '@open-pencil/canvaskit'
import { SceneGraph, type Effect, type Fill, type SceneNode } from '@open-pencil/scene-graph'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { expectDefined } from '@open-pencil/test-support/assert'

import { computeAllLayouts } from '#core/layout'

const TEAL: Color = { r: 0.1, g: 0.5, b: 0.5, a: 1 }
const CORAL: Color = { r: 0.95, g: 0.45, b: 0.35, a: 1 }
const CREAM: Color = { r: 0.98, g: 0.95, b: 0.88, a: 1 }
const INK: Color = { r: 0.12, g: 0.12, b: 0.18, a: 1 }

export const solid = (color: Color, opacity = 1): Fill => ({
  type: 'SOLID',
  color,
  opacity,
  visible: true
})
const fade = (type: 'GRADIENT_LINEAR' | 'GRADIENT_RADIAL', quarterTurn = false): Fill => ({
  type,
  color: TEAL,
  opacity: 1,
  visible: true,
  gradientStops: [
    { position: 0, color: CORAL },
    { position: 0.6, color: CREAM },
    { position: 1, color: { ...TEAL, a: 0.4 } }
  ],
  gradientTransform: quarterTurn
    ? { m00: 0, m01: 1, m02: 0, m10: -1, m11: 0, m12: 1 }
    : { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 }
})
const slantedFade: Fill = {
  ...fade('GRADIENT_LINEAR'),
  gradientTransform: { m00: 0.7, m01: 0.7, m02: -0.2, m10: -0.7, m11: 0.7, m12: 0.5 }
}

const shadow = (fields: Partial<Effect> = {}): Effect => ({
  type: 'DROP_SHADOW',
  color: { r: 0, g: 0, b: 0, a: 0.4 },
  offset: { x: 4, y: 6 },
  radius: 10,
  spread: 0,
  visible: true,
  ...fields
})
const effect = (type: Effect['type'], radius: number): Effect => shadow({ type, radius })

/** A photo-like PNG far larger than Roblox keeps. */
function largePhoto(ck: CanvasKit): Uint8Array {
  const surface = expectDefined(ck.MakeSurface(2400, 1600), 'a surface')
  const canvas = surface.getCanvas()
  const paint = new ck.Paint()
  paint.setShader(
    ck.Shader.MakeLinearGradient(
      [0, 0],
      [2400, 1600],
      [ck.Color(20, 60, 160), ck.Color(240, 180, 60)],
      null,
      ck.TileMode.Clamp
    )
  )
  canvas.drawPaint(paint)
  paint.setShader(null)
  paint.setColor(ck.Color(250, 250, 250))
  canvas.drawCircle(700, 500, 300, paint)
  surface.flush()
  const image = surface.makeImageSnapshot()
  const bytes = expectDefined(image.encodeToBytes(), 'the encoded photo')
  image.delete()
  paint.delete()
  surface.delete()
  return bytes
}

export const AWKWARD_NAME = 'Shop <1> & "sale" / café: *?\u0001'

/** A made-up screen with everything that is hard to bring into Roblox. */
export function awkwardDesign(ck: CanvasKit) {
  const graph = new SceneGraph()
  const page = graph.getPages()[0]
  graph.images.set('photo', largePhoto(ck))
  const frame = graph.createNode('FRAME', page.id, {
    name: AWKWARD_NAME,
    x: 130,
    y: -45,
    width: 900,
    height: 700,
    fills: [solid(CREAM)],
    clipsContent: true
  })
  const box = (name: string, fields: Partial<SceneNode>, parentId = frame.id) =>
    graph.createNode('RECTANGLE', parentId, {
      name,
      width: 80,
      height: 60,
      fills: [solid(TEAL)],
      ...fields
    })
  const holder = (name: string, fields: Partial<SceneNode>, parentId = frame.id) =>
    graph.createNode('FRAME', parentId, { name, fills: [], clipsContent: false, ...fields })
  const text = (name: string, value: string, fields: Partial<SceneNode>, parentId = frame.id) =>
    graph.createNode('TEXT', parentId, {
      name,
      text: value,
      fontFamily: 'Inter',
      fontSize: 16,
      fills: [solid(INK)],
      width: 200,
      height: 24,
      textAutoResize: 'HEIGHT',
      ...fields
    })

  // Turned layers, alone, with children, and mirrored.
  box('Turned', { x: 30, y: 30, rotation: 20, cornerRadius: 12, fills: [fade('GRADIENT_LINEAR')] })
  const turned = holder('Turned card', {
    x: 150,
    y: 30,
    width: 100,
    height: 70,
    rotation: -15,
    fills: [solid(CORAL)],
    cornerRadius: 8
  })
  box('On the card', { x: 10, y: 10, width: 30, height: 30 }, turned.id)
  text('Card words', 'Turned', { x: 35, y: 12, width: 64 }, turned.id)
  box('Mirrored', { x: 280, y: 30, flipX: true, topLeftRadius: 30, independentCorners: true })
  // Gradients that Roblox has, and one it has not.
  box('Down', { x: 380, y: 30, fills: [fade('GRADIENT_LINEAR', true)] })
  box('Round', { x: 470, y: 30, fills: [fade('GRADIENT_RADIAL')] })
  box('Slanted fade', { x: 560, y: 30, fills: [slantedFade] })
  // Masks, blends, and blurs.
  const window = holder('Masked photo', { x: 640, y: 20, width: 120, height: 90 })
  graph.createNode('ELLIPSE', window.id, {
    name: 'Mask',
    x: 20,
    width: 90,
    height: 90,
    fills: [solid(INK)],
    isMask: true
  })
  box('Wide', { width: 120, height: 90, fills: [solid(CORAL)] }, window.id)
  const loose = holder('Blends', { x: 30, y: 130, width: 260, height: 100 })
  box('Under', { width: 120, height: 90, fills: [solid(CORAL)] }, loose.id)
  box('Multiplied', { x: 60, y: 20, blendMode: 'MULTIPLY' }, loose.id)
  box('Blurred', { x: 170, y: 10, effects: [effect('LAYER_BLUR', 8)] }, loose.id)
  // Shadows, with and without what Roblox can cast.
  box('Shadow', { x: 320, y: 140, cornerRadius: 10, effects: [shadow()] })
  box('Inner shadow', { x: 430, y: 140, effects: [shadow({ type: 'INNER_SHADOW' })] })
  box('Spread shadow', { x: 540, y: 140, effects: [shadow({ spread: 6 })] })
  // Strokes: plain, dashed, and one its frame's children cover.
  const edge = { ...solid(INK), weight: 4 }
  box('Outside edge', { x: 660, y: 140, strokes: [{ ...edge, align: 'OUTSIDE' }] })
  box('Dashes', { x: 780, y: 140, strokes: [{ ...edge, align: 'INSIDE', dashPattern: [8, 4] }] })
  const covered = holder('Covered edge', {
    x: 780,
    y: 30,
    width: 90,
    height: 70,
    clipsContent: true,
    strokes: [{ ...edge, align: 'INSIDE' }]
  })
  box('Cover', { width: 90, height: 70, fills: [solid(CORAL)] }, covered.id)
  // See-through layers whose parts overlap, and ones whose parts do not.
  const ghost = holder('Ghost', { x: 30, y: 250, width: 150, height: 90, opacity: 0.5 })
  box('Back', {}, ghost.id)
  box('Front', { x: 40, y: 20, fills: [solid(CORAL)] }, ghost.id)
  const faint = holder('Faint', { x: 200, y: 250, width: 200, height: 70, opacity: 0.4 })
  box('Left', {}, faint.id)
  box('Right', { x: 100 }, faint.id)
  // A round corner that cuts what the frame holds.
  const round = holder('Round window', {
    x: 420,
    y: 230,
    width: 120,
    height: 120,
    cornerRadius: 40,
    clipsContent: true,
    fills: [solid(TEAL)]
  })
  box('Corner piece', { width: 70, height: 70, fills: [solid(CORAL)] }, round.id)
  // Layers without a look, twice with one name, hidden, and locked.
  holder('Empty', { x: 560, y: 230, width: 50, height: 50 })
  box('Twin', { x: 560, y: 240, width: 40, height: 40 })
  box('Twin', { x: 610, y: 240, width: 40, height: 40, locked: true })
  box('Hidden', { x: 560, y: 290, visible: false })
  // Shapes.
  graph.createNode('ELLIPSE', frame.id, {
    name: 'Dot',
    x: 670,
    y: 240,
    width: 50,
    height: 50,
    fills: [solid(CORAL)]
  })
  graph.createNode('LINE', frame.id, {
    name: 'Rule',
    x: 670,
    y: 310,
    width: 180,
    height: 0,
    strokes: [{ ...edge, align: 'CENTER' }]
  })
  graph.createNode('LINE', frame.id, {
    name: 'Slope',
    x: 670,
    y: 325,
    width: 120,
    height: 0,
    rotation: 12,
    strokes: [{ ...edge, align: 'CENTER' }]
  })
  graph.createNode('STAR', frame.id, {
    name: 'Star',
    x: 750,
    y: 240,
    width: 60,
    height: 60,
    fills: [solid(TEAL)]
  })
  // A very large picture, cropped and adjusted.
  box('Photo', {
    x: 30,
    y: 370,
    width: 300,
    height: 140,
    cornerRadius: 16,
    fills: [
      {
        ...solid(CREAM),
        type: 'IMAGE',
        imageHash: 'photo',
        imageScaleMode: 'CROP',
        imageTransform: { m00: 0.6, m01: 0, m02: 0.1, m10: 0, m11: 0.42, m12: 0.1 },
        filters: { exposure: 0.2, saturation: -0.6, contrast: 0.2 }
      }
    ]
  })
  // Auto layout that grows and hugs.
  const row = holder('Row', {
    x: 360,
    y: 370,
    width: 500,
    height: 80,
    layoutMode: 'HORIZONTAL',
    itemSpacing: 10,
    paddingLeft: 12,
    paddingRight: 20,
    paddingTop: 8,
    paddingBottom: 8,
    primaryAxisSizing: 'FIXED',
    counterAxisSizing: 'FIXED',
    counterAxisAlign: 'CENTER',
    fills: [solid(TEAL, 0.3)]
  })
  box('First', { width: 60, height: 40 }, row.id)
  box('Grows', { height: 50, layoutGrow: 1, fills: [solid(CORAL)] }, row.id)
  const hug = holder(
    'Hugs',
    {
      layoutMode: 'VERTICAL',
      itemSpacing: 4,
      paddingLeft: 6,
      paddingRight: 6,
      paddingTop: 6,
      paddingBottom: 6,
      primaryAxisSizing: 'HUG',
      counterAxisSizing: 'HUG',
      fills: [solid(INK)]
    },
    row.id
  )
  box('Top', { width: 40, height: 16, fills: [solid(CREAM)] }, hug.id)
  box('Bottom', { width: 70, height: 16, fills: [solid(CORAL)] }, hug.id)
  const spread = holder('Spread', {
    x: 360,
    y: 465,
    width: 500,
    height: 40,
    layoutMode: 'HORIZONTAL',
    primaryAxisAlign: 'SPACE_BETWEEN',
    counterAxisAlign: 'MAX',
    primaryAxisSizing: 'FIXED',
    counterAxisSizing: 'FIXED'
  })
  for (const name of ['A', 'B', 'C']) box(name, { width: 50, height: 30 }, spread.id)
  // Text in several styles.
  text('Styled', 'Plain, bold & <coloured>\nsecond line', {
    x: 30,
    y: 540,
    width: 260,
    height: 48,
    styleRuns: [
      { start: 7, length: 4, style: { fontWeight: 700 } },
      { start: 14, length: 10, style: { fills: [solid(CORAL)], textDecoration: 'UNDERLINE' } }
    ]
  })
  text('Long', 'A longer text that has to break over a few lines in its narrow box.', {
    x: 320,
    y: 540,
    width: 160,
    height: 90
  })
  text('Right', 'To the right', { x: 500, y: 540, textAlignHorizontal: 'RIGHT' })
  text('Spaced', 'WIDE', { x: 720, y: 540, letterSpacing: { value: 6, unit: 'PIXELS' } })
  text('Huge', 'Huge', { x: 500, y: 580, width: 380, height: 130, fontSize: 110 })
  computeAllLayouts(graph, page.id)
  return { graph, frame }
}
