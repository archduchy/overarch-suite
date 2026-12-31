import { compact, omit } from 'es-toolkit'

import { svgElement, type SVGNode } from './node'

/** Attributes that make an element draw apart from what lies behind it, and so its content too. */
const APART = ['opacity', 'filter', 'mask', 'clip-path']

const ownBlend = ({ attrs }: SVGNode): boolean =>
  'style' in attrs && String(attrs.style).includes('mix-blend-mode')

/** Whether an element, or one inside it, blends with what lies behind the element. */
function blendsWithBehind(node: SVGNode): boolean {
  if (ownBlend(node)) return true
  if (APART.some((name) => name in node.attrs)) return false
  return node.children.some((child) => typeof child !== 'string' && blendsWithBehind(child))
}

/**
 * What a frame holds, clipped to its outline. A group with a `clip-path` is drawn apart from what
 * lies behind it (CSS Masking 1, section 5.1), so a blend mode inside one has nothing to blend
 * with, which Chrome follows. So an element that blends is clipped by one of its own that carries
 * the blend mode, and what lies between such elements shares a clipped group. `transform` maps the
 * content to the axes the outline is in.
 */
export function clipContent(content: SVGNode[], clipId: string, transform = ''): SVGNode[] {
  const clip = { 'clip-path': `url(#${clipId})` }
  const placed = (nodes: SVGNode[]) => (transform ? [svgElement('g', { transform }, nodes)] : nodes)
  const out: SVGNode[] = []
  let plain: SVGNode[] = []
  const closeRun = () => {
    if (plain.length > 0) out.push(svgElement('g', clip, placed(plain)))
    plain = []
  }
  for (const node of content) {
    if (!blendsWithBehind(node)) {
      plain.push(node)
      continue
    }
    closeRun()
    if (ownBlend(node)) {
      const drawn = { ...node, attrs: omit(node.attrs, ['style']) }
      out.push(svgElement('g', { ...clip, style: node.attrs.style }, placed([drawn])))
      continue
    }
    const inner = compact([transform, node.attrs.transform]).join(' ')
    const children = node.children.filter((child) => typeof child !== 'string')
    out.push({
      ...node,
      attrs: omit(node.attrs, ['transform']),
      children: clipContent(children, clipId, inner)
    })
  }
  closeRun()
  return out
}
