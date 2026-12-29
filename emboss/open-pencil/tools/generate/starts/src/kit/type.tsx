/** @jsxImportSource @open-pencil/design-jsx */
import { isEqual } from 'es-toolkit'

import {
  Text,
  type BaseProps,
  type ComponentProperty,
  type DesignVariable,
  type TreeNode
} from '@open-pencil/design-jsx'
import type { SceneGraph, SceneNode, TextLength } from '@open-pencil/scene-graph'
import { createSharedStyle, sharedStylePatch } from '@open-pencil/scene-graph/shared-styles'

/** The one font family the starts use: the editor carries it, so it is there without a network. */
export const FONT = 'Inter'

/** A text style as a design lists it, lengths in pixels. */
export interface TypeStyle {
  size: number
  weight: number
  line: number
  tracking?: number
}

export type TypeStyles = Record<string, TypeStyle>

/** Writes texts in the styles a design lists; a text in no style of the list cannot be written. */
export type Write<Styles extends TypeStyles> = (
  style: keyof Styles & string,
  content: string | ComponentProperty<string>,
  color: DesignVariable,
  props?: BaseProps
) => TreeNode

export function writer<Styles extends TypeStyles>(styles: Styles): Write<Styles> {
  return (style, content, color, props = {}) => {
    const { size, weight, line, tracking = 0 } = styles[style]
    return (
      <Text
        name={typeof content === 'string' ? content : content.name}
        font={FONT}
        size={size}
        weight={weight}
        lineHeight={line}
        letterSpacing={tracking}
        color={color}
        text={content}
        {...props}
      />
    )
  }
}

/** A text style of the document: how it writes, and the layer that keeps it. */
export interface DocumentStyle {
  type: TypeStyle
  layer: SceneNode
}

function pixels(value = 0): TextLength {
  return { value, unit: 'PIXELS' }
}

/** Makes `styles` the document's text styles, in the order the design lists them. */
export function createTextStyles(graph: SceneGraph, styles: TypeStyles): DocumentStyle[] {
  return Object.entries(styles).map(([name, type]) => ({
    type,
    layer: createSharedStyle(graph, 'TEXT', {
      name,
      fontFamily: FONT,
      fontSize: type.size,
      fontWeight: type.weight,
      lineHeight: pixels(type.line),
      letterSpacing: pixels(type.tracking)
    })
  }))
}

function isWrittenIn(node: SceneNode, type: TypeStyle): boolean {
  return (
    node.fontSize === type.size &&
    node.fontWeight === type.weight &&
    isEqual(node.lineHeight, pixels(type.line)) &&
    isEqual(node.letterSpacing, pixels(type.tracking))
  )
}

/** Links the texts under `rootId` to the style each is written in. Instances have their component's. */
export function linkTexts(graph: SceneGraph, rootId: string, styles: DocumentStyle[]): void {
  for (const node of graph.getChildren(rootId)) {
    if (node.type === 'INSTANCE') continue
    if (node.type !== 'TEXT') {
      linkTexts(graph, node.id, styles)
      continue
    }
    const style = styles.find(({ type }) => isWrittenIn(node, type))
    const styleId = style?.layer.source.id
    if (!style || !styleId) throw new Error(`No text style for "${node.name}"`)
    graph.updateNode(node.id, sharedStylePatch(graph, 'text', node, styleId, style.layer))
  }
}
