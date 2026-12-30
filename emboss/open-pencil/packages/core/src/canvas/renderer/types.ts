import type { SceneNode, VectorNetwork } from '@open-pencil/scene-graph'
import type { AnimatedLayer } from '@open-pencil/scene-graph/motion'
import type { Color, Rect, Vector } from '@open-pencil/scene-graph/primitives'
import type { SnapGuide } from '@open-pencil/scene-graph/snap'

import type { AnnotationNames, AnnotationOverlayState } from '#core/canvas/annotations/types'
import type { GuideOverlayState } from '#core/canvas/guides/types'
import type { DesignIssueOverlay } from '#core/canvas/issues/types'
import type { TitleButtonRef, TitleLayout } from '#core/canvas/labels/title/types'
import type { OutlineViewOptions } from '#core/canvas/outline-view'
import type { NodeEditOverlayState } from '#core/canvas/overlays/node-edit'
import type { PixelPreviewScale } from '#core/canvas/pixel-preview'
import type { TextMatchOverlay } from '#core/canvas/text-matches/types'
import type { ConnectorTarget } from '#core/editor/connectors/attach'
import type { FramePlay } from '#core/editor/play/in-place'
import type {
  BlurRampEdit,
  GradientEdit,
  MeshEdit,
  PencilState,
  ShaderEdit,
  ShapeHandleHover
} from '#core/editor/types'
import type { RotationPreview } from '#core/geometry'
import type { TextEditor } from '#core/text/editor'

/** Selection chrome on the canvas and the text drawn on it, such as size pills and ruler badges. */
export interface SelectionTheme {
  color: Color
  foreground: Color
}

export interface RulerTheme {
  background: Color
  tick: Color
  text: Color
}

export type MeasurementMode = 'off' | 'shallow' | 'deep'

/** Where a collaborator or an agent is working, in world coordinates. */
export interface PresenceCursor {
  /** Who it is, kept between updates; editors use it to glide a cursor rather than jump it. */
  id?: string
  kind: 'person' | 'agent'
  name: string
  /** A person's color, or the color of the person who runs the agent. */
  color: Color
  x: number
  y: number
  selection?: string[]
  /** Outlines in world coordinates of what is not a layer yet, such as streamed JSX. */
  outline?: Rect[]
}

/** Where a presentation draws an animating layer, relative to where it is. */
export interface LayerMotion {
  x: number
  y: number
  opacity: number
}

export interface RenderOverlays {
  /** Draws layers as outlines instead of their paints, as Figma's outline view. */
  outlineView?: OutlineViewOptions
  /** Shows the layers rasterized at this many pixels per canvas unit. */
  pixelPreview?: PixelPreviewScale
  /** Whether the canvas previews: it draws the design without labels or editing outlines. */
  playing?: boolean
  /** Nodes a previewing canvas draws from its preview session instead of the document. */
  /** Layers a previewing canvas leaves to its live islands. */
  playIslands?: ReadonlySet<string>
  /** Layers the view leaves out ("Hide the others"); exports pass none and draw them. */
  viewHidden?: ReadonlySet<string>
  /**
   * Layers a presentation moves or fades as they animate onto or off their slide, by ID: an offset
   * in their parent's coordinates and an opacity the layer's own is multiplied by.
   */
  layerMotion?: ReadonlyMap<string, LayerMotion>
  /** The order a layer's children draw in while a prototype plays; `paintOrder` without it. */
  childOrder?: (node: SceneNode) => readonly string[]
  /**
   * Layers a playing timeline animates, by ID: the fields their keyframes change at the moment
   * drawn, and the move, turn, and scale they have only while animating.
   */
  motion?: ReadonlyMap<string, AnimatedLayer>
  /**
   * Where each playing timeline is, in seconds, by its frame's ID: what a layer that plays a file
   * of its own, such as a Lottie frame, seeks to. A frame not here is at its timeline's start.
   */
  moments?: ReadonlyMap<string, number>
  hoveredNodeId?: string | null
  /** Draw the pixel grid when zoomed in far enough. */
  showPixelGrid?: boolean
  /** Show authored guides in the editor overlay unless explicitly hidden. */
  showGuides?: boolean
  /** Draw annotation cards and saved measurements unless explicitly hidden. */
  showAnnotations?: boolean
  annotationNames?: AnnotationNames | null
  annotations?: AnnotationOverlayState
  /** Draw the selection's size under it; drawn unless false. */
  showSizeLabels?: boolean
  /** What the titles of frames and components show. */
  titleLayout?: TitleLayout
  /** Whether a layer can play, and how it plays now, for its title's Play. */
  titlePlay?: (node: SceneNode) => FramePlay
  /** The title button under the pointer, drawn on a tint. */
  hoveredTitleButton?: TitleButtonRef | null
  /** The layer whose title row the pointer is on, which shows its buttons kept for hover. */
  hoveredTitleRow?: string | null
  /** The gradient whose handles to draw in place of the selection. */
  gradientEdit?: GradientEdit | null
  /** The progressive blur whose start and end handles to draw in place of the selection. */
  blurRampEdit?: BlurRampEdit | null
  shaderEdit?: ShaderEdit | null
  /** The mesh gradient whose points and handles to draw in place of the selection. */
  meshEdit?: MeshEdit | null
  transforming?: boolean
  measurementMode?: MeasurementMode
  editingTextId?: string | null
  /** The layer whose name a field over the canvas renames, whose title the canvas leaves out. */
  renamingLabelId?: string | null
  textEditor?: TextEditor | null
  marquee?: Rect | null
  snapGuides?: SnapGuide[]
  guides?: GuideOverlayState
  rotationPreview?: RotationPreview | null
  dropTargetId?: string | null
  layoutInsertIndicator?: {
    x: number
    y: number
    length: number
    direction: 'HORIZONTAL' | 'VERTICAL'
  } | null
  autoLayoutHover?: {
    nodeId: string
    kind: 'frame' | 'children' | 'spacing' | 'spacing-value' | 'padding' | 'padding-value'
    index?: number
    side?: 'top' | 'right' | 'bottom' | 'left'
  } | null
  /** The selected shape's handles and the label of the one in use. */
  shapeHandleHover?: ShapeHandleHover | null
  /** The layer a connector end would attach to, outlined with its magnets. */
  connectorTarget?: ConnectorTarget | null
  penState?: {
    vertices: Vector[]
    segments: Array<{
      start: number
      end: number
      tangentStart: Vector
      tangentEnd: Vector
    }>
    dragTangent: Vector | null
    oppositeDragTangent?: Vector | null
    closingToFirst: boolean
    pendingClose?: boolean
    closeTangent?: Vector | null
    cursorX?: number
    cursorY?: number
  } | null
  pencilState?: PencilState | null
  /** The areas the shape builder is over, in canvas coordinates. */
  shapeBuilder?: readonly VectorNetwork[] | null
  nodeEditState?: NodeEditOverlayState | null
  presenceCursors?: PresenceCursor[]
  designIssues?: DesignIssueOverlay | null
  textMatches?: TextMatchOverlay | null
  codeFocusNodeId?: string | null
  /** The Scale tool hides the rotation handle, since it only scales. */
  scaleTool?: boolean
}
