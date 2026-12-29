import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'

import { layoutExtras, type LayoutExtras } from '@/app/editor/simple/layout'
import { layerMentions, type MentionKind } from '@/app/editor/simple/mentions'
import { hasSection, LAYER_SECTION_NAMES, type LayerSection } from '@/app/editor/simple/sections'
import { hasOwnSizing } from '@/app/editor/simple/size'
import { strokeDetailed } from '@/app/editor/simple/stroke'
import { typographyExtras, type TypographyExtra } from '@/app/editor/simple/typography'

/** How the simple panel answers for what a layer has: how it shows, or what names it. */
type Answer =
  /** A control the simple panel always has, or a section only one kind of layer has. */
  | 'always'
  /** A control within a section, once it holds something; checked in the browser. */
  | 'in use'
  /** The full editor's design panel has no control for it either, or it follows from the rest. */
  | 'not in the full panel'
  | { section: LayerSection; as: Partial<SceneNode> }
  | { text: TypographyExtra; as: Partial<SceneNode> }
  /** Auto layout the short section adds a control for; `null` for one it always has. */
  | { layout: keyof LayoutExtras | null; as: Partial<SceneNode> }
  | { stroke: Partial<SceneNode> }
  | { size: Partial<SceneNode> }
  | { mention: MentionKind; as: Partial<SceneNode> }

const none = 'not in the full panel'
const layout = { section: 'layout', as: { layoutMode: 'HORIZONTAL' } } as const
const auto = { layoutMode: 'HORIZONTAL' } as const
const constraints = { section: 'constraints' } as const

/** Every property of a layer; a new one fails the type check until someone decides about it. */
const PROPERTIES: Record<keyof SceneNode, Answer> = {
  // Who the layer is; its header and the layers panel show it.
  id: none,
  type: 'always',
  name: 'always',
  parentId: 'always',
  childIds: 'always',
  visible: 'always',
  locked: 'always',
  autoRename: none,
  expanded: none,
  source: none,
  pluginData: none,
  pluginRelaunchData: none,
  internalOnly: none,
  deletedFrom: none,
  // Place and size
  x: 'always',
  y: 'always',
  width: 'always',
  height: 'always',
  rotation: 'in use',
  skew: 'in use',
  flipX: 'in use',
  flipY: 'in use',
  derivedLayout: none,
  minWidth: { size: { minWidth: 10 } },
  maxWidth: { size: { maxWidth: 10 } },
  minHeight: { size: { minHeight: 10 } },
  maxHeight: { size: { maxHeight: 10 } },
  relativeWidth: { size: { relativeWidth: { share: 0.5, offset: 0 } as never } },
  relativeHeight: { size: { relativeHeight: { share: 0.5, offset: 0 } as never } },
  targetAspectRatio: { size: { targetAspectRatio: { x: 1, y: 1 } } },
  horizontalConstraint: { ...constraints, as: { horizontalConstraint: 'MAX' } },
  verticalConstraint: { ...constraints, as: { verticalConstraint: 'CENTER' } },
  clipsContent: 'in use',
  // Look
  opacity: 'always',
  cornerRadius: 'always',
  topLeftRadius: 'in use',
  topRightRadius: 'in use',
  bottomRightRadius: 'in use',
  bottomLeftRadius: 'in use',
  independentCorners: 'in use',
  cornerSmoothing: 'in use',
  blendMode: 'in use',
  arcData: 'in use',
  pointCount: 'always',
  starInnerRadius: 'always',
  isMask: 'always',
  maskType: 'always',
  maskIsOutline: 'always',
  booleanOperation: 'always',
  handleMirroring: 'always',
  vectorNetwork: none,
  fillGeometry: none,
  strokeGeometry: none,
  // Colour, outline, effects, guides
  fills: 'always',
  fillStyleId: 'always',
  strokes: 'always',
  strokeStyleId: 'always',
  strokeWeight: 'always',
  strokeAlign: 'in use',
  independentStrokeWeights: 'in use',
  borderTopWeight: 'in use',
  borderRightWeight: 'in use',
  borderBottomWeight: 'in use',
  borderLeftWeight: 'in use',
  strokeCap: { stroke: { strokeCap: 'ROUND' } },
  strokeJoin: { stroke: { strokeJoin: 'BEVEL' } },
  strokeMiterLimit: { stroke: { strokeMiterLimit: 9 } },
  dashPattern: { stroke: { dashPattern: [4, 4] } },
  variableWidthPoints: { stroke: { variableWidthPoints: [{}] as never } },
  effects: { section: 'effects', as: { effects: [{}] as never } },
  effectStyleId: { section: 'effects', as: { effectStyleId: 's' } },
  layoutGrids: { section: 'layout-guides', as: { layoutGrids: [{}] as never } },
  gridStyleId: { section: 'layout-guides', as: { gridStyleId: 's' } },
  guides: none,
  sharedStyleType: none,
  styleOrderKey: none,
  // Text
  text: 'always',
  fontSize: 'always',
  fontFamily: 'always',
  fontWeight: 'always',
  italic: 'always',
  fontStyle: 'always',
  textStyleId: 'always',
  textAlignHorizontal: 'always',
  textDecoration: { text: 'strikethrough', as: { textDecoration: 'STRIKETHROUGH' } },
  textDecorationStyle: { text: 'decoration', as: { textDecorationStyle: 'WAVY' } },
  textDecorationThickness: { text: 'decoration', as: { textDecorationThickness: 3 } },
  textDecorationFills: { text: 'decoration', as: { textDecorationFills: [{}] as never } },
  textDecorationSkipInk: { text: 'decoration', as: { textDecorationSkipInk: false } },
  textUnderlineOffset: { text: 'decoration', as: { textUnderlineOffset: 2 } },
  textAlignVertical: { text: 'vertical-align', as: { textAlignVertical: 'BOTTOM' } },
  textDirection: { text: 'direction', as: { textDirection: 'RTL' } },
  textCase: { text: 'case', as: { textCase: 'UPPER' } },
  leadingTrim: { text: 'vertical-trim', as: { leadingTrim: 'CAP_HEIGHT' } },
  lineHeight: { text: 'line-height', as: { lineHeight: { value: 20, unit: 'PIXELS' } } },
  letterSpacing: { text: 'letter-spacing', as: { letterSpacing: { value: 2, unit: 'PIXELS' } } },
  maxLines: { text: 'truncation', as: { maxLines: 2 } },
  textTruncation: { text: 'truncation', as: { textTruncation: 'ENDING' } },
  textParagraphs: { text: 'lists', as: { textParagraphs: [{}] as never } },
  listSpacing: { text: 'lists', as: { listSpacing: 4 } },
  paragraphSpacing: { text: 'lists', as: { paragraphSpacing: 4 } },
  paragraphIndent: { text: 'lists', as: { paragraphIndent: 4 } },
  hangingList: { text: 'lists', as: { hangingList: true } },
  fontVariations: { text: 'axes', as: { fontVariations: [{}] as never } },
  fontFeatures: { text: 'features', as: { fontFeatures: [{}] as never } },
  styleRuns: {
    text: 'case',
    as: { styleRuns: [{ start: 0, length: 1, style: { textCase: 'UPPER' } }] }
  },
  textAutoResize: 'always',
  textLanguage: none,
  opticalSizeFromFontSize: none,
  textPicture: none,
  derivedTextGlyphs: none,
  derivedTextHeight: none,
  textPathData: none,
  textPathBox: none,
  // Auto layout: the settings mean nothing without one.
  layoutMode: layout,
  layoutDirection: { layout: 'readingDirection', as: { layoutDirection: 'RTL' } },
  layoutWrap: { layout: 'wrap', as: { layoutWrap: 'WRAP' } },
  primaryAxisAlign: { layout: 'spread', as: { primaryAxisAlign: 'SPACE_BETWEEN' } },
  counterAxisAlign: { layout: 'settings', as: { counterAxisAlign: 'BASELINE' } },
  counterAxisAlignContent: {
    layout: 'wrap',
    as: { layoutWrap: 'WRAP', counterAxisAlignContent: 'SPACE_BETWEEN' }
  },
  primaryAxisSizing: layout,
  counterAxisSizing: layout,
  itemSpacing: { layout: null, as: { itemSpacing: 8 } },
  counterAxisSpacing: { layout: 'wrap', as: { layoutWrap: 'WRAP', counterAxisSpacing: 8 } },
  paddingTop: { layout: 'fourPaddings', as: { paddingTop: 8 } },
  paddingRight: { layout: 'fourPaddings', as: { paddingRight: 8 } },
  paddingBottom: { layout: 'fourPaddings', as: { paddingBottom: 8 } },
  paddingLeft: { layout: 'fourPaddings', as: { paddingLeft: 8 } },
  itemReverseZIndex: { layout: 'settings', as: { itemReverseZIndex: true } },
  strokesIncludedInLayout: { layout: 'settings', as: { strokesIncludedInLayout: true } },
  shrinksPastPadding: layout,
  gridTemplateColumns: layout,
  gridTemplateRows: layout,
  gridColumnGap: layout,
  gridRowGap: layout,
  gridPosition: none,
  layoutPositioning: 'in use',
  layoutGrow: 'in use',
  layoutAlignSelf: 'in use',
  // Notes, shapes, connectors, slides: sections of their own kind of layer.
  connectorStart: 'always',
  connectorEnd: 'always',
  connectorLineType: 'always',
  connectorStartCap: 'always',
  connectorEndCap: 'always',
  connectorControlPoints: none,
  connectorCurveHandles: none,
  connectorLabelPosition: none,
  shapeWithTextType: 'always',
  shapeUserHeight: none,
  shapeTruncates: none,
  slide: 'always',
  animation: 'always',
  // Prototype and motion
  interactions: { mention: 'prototypeActions', as: { interactions: [{}] as never } },
  flowStart: { mention: 'prototypeStart', as: { flowStart: {} as never } },
  prototypeDevice: none,
  prototypeBackground: none,
  scrollDirection: { mention: 'scrolling', as: { scrollDirection: 'VERTICAL' } },
  scrollBehavior: { mention: 'scrolling', as: { scrollBehavior: 'FIXED' as never } },
  overlaySettings: { mention: 'overlay', as: { overlaySettings: {} as never } },
  keyframeTracks: { mention: 'motion', as: { keyframeTracks: { a: {} } as never } },
  timeline: { mention: 'motion', as: { timeline: {} as never } },
  motionPresets: { mention: 'motion', as: { motionPresets: [{}] as never } },
  // Components
  componentId: 'always',
  instanceOverrides: 'always',
  componentPropertyDefinitions: 'in use',
  componentPropertyReferences: 'in use',
  componentPropertyAssignments: 'always',
  componentPropertyValues: 'always',
  componentKey: none,
  sourceLibraryKey: none,
  publishId: none,
  overrideKey: none,
  sharedSymbolVersion: none,
  publishedVersion: none,
  librarySource: 'always',
  libraryLayerId: none,
  isPublishable: none,
  isSymbolPublishable: none,
  isExposedInstance: none,
  symbolDescription: none,
  symbolLinks: none,
  variantPropSpecs: 'always',
  componentScale: none,
  // The rest
  boundVariables: { mention: 'linkedVariables', as: { boundVariables: { opacity: 'v' } } },
  variableBindingScales: none,
  variableAssignmentScales: none,
  variableModes: 'in use',
  exportSettings: 'always',
  status: { section: 'status', as: { status: 'ready' } },
  annotations: { mention: 'layerNotes', as: { annotations: [{}] as never } },
  measurements: none,
  annotationCategories: none
}

function layer(changes: Partial<SceneNode> = {}, type: SceneNode['type'] = 'FRAME') {
  const graph = new SceneGraph()
  const node = graph.createNode(type, graph.getPages()[0].id)
  return { graph, node: { ...node, ...changes } }
}

describe('what the simple panel makes of a layer’s properties', () => {
  test('a plain layer has none of the sections left out, and nothing to mention', () => {
    for (const type of ['FRAME', 'RECTANGLE', 'ELLIPSE', 'GROUP', 'LINE', 'VECTOR'] as const) {
      const { graph, node } = layer({}, type)
      expect(LAYER_SECTION_NAMES.filter((name) => hasSection(name, [node], graph))).toEqual([])
      expect(layerMentions([node])).toEqual([])
      expect(strokeDetailed(node)).toBe(false)
      expect(hasOwnSizing(graph, node)).toBe(false)
    }
    expect([...typographyExtras([layer({}, 'TEXT').node])]).toEqual([])
  })

  for (const [property, answer] of Object.entries(PROPERTIES)) {
    if (typeof answer === 'string') continue
    test(`${property} is never hidden without a word`, () => {
      if ('layout' in answer) {
        const { graph, node } = layer({ ...auto, ...answer.as })
        expect(hasSection('layout', [node], graph)).toBe(true)
        if (answer.layout) expect(layoutExtras(node)[answer.layout]).toBe(true)
      } else if ('stroke' in answer) {
        expect(strokeDetailed(layer(answer.stroke).node)).toBe(true)
      } else if ('size' in answer) {
        const { graph, node } = layer(answer.size)
        expect(hasOwnSizing(graph, node)).toBe(true)
      } else if ('section' in answer) {
        const { graph, node } = layer(answer.as)
        expect(hasSection(answer.section, [node], graph)).toBe(true)
      } else if ('text' in answer) {
        expect([...typographyExtras([layer(answer.as, 'TEXT').node])]).toEqual([answer.text])
      } else {
        expect(layerMentions([layer(answer.as).node])).toEqual([{ kind: answer.mention, count: 1 }])
      }
    })
  }

  test('one of several layers is enough to show a section', () => {
    const { graph, node } = layer()
    const other = layer({ status: 'ready' }).node
    expect(hasSection('status', [node, other], graph)).toBe(true)
  })
})
