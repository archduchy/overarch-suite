import type { CharacterStyleOverride, SceneNode } from '@open-pencil/scene-graph'

/** The text settings the simple panel leaves out until a text uses them. */
export type TypographyExtra =
  | 'axes'
  | 'line-height'
  | 'letter-spacing'
  | 'direction'
  | 'vertical-align'
  | 'vertical-trim'
  | 'strikethrough'
  | 'decoration'
  | 'link'
  | 'case'
  | 'truncation'
  | 'lists'
  | 'features'

type TextStyle = Partial<SceneNode> | CharacterStyleOverride

/** The settings a text's own style, or that of some of its characters, holds. */
const STYLE_EXTRAS: Partial<Record<TypographyExtra, (style: TextStyle) => boolean>> = {
  axes: (style) => !!style.fontVariations?.length,
  'line-height': (style) => !!style.lineHeight || 'lineHeight' in (style.boundVariables ?? {}),
  'letter-spacing': (style) =>
    !!style.letterSpacing?.value || 'letterSpacing' in (style.boundVariables ?? {}),
  strikethrough: (style) => style.textDecoration === 'STRIKETHROUGH',
  decoration: (style) =>
    (!!style.textDecorationStyle && style.textDecorationStyle !== 'SOLID') ||
    typeof style.textDecorationThickness === 'number' ||
    typeof style.textUnderlineOffset === 'number' ||
    !!style.textDecorationFills?.length ||
    style.textDecorationSkipInk === false,
  link: (style) => 'hyperlink' in style && !!style.hyperlink,
  case: (style) => !!style.textCase && style.textCase !== 'ORIGINAL',
  features: (style) => !!style.fontFeatures?.length
}

/** The settings a text holds as a whole. */
const TEXT_EXTRAS: Partial<Record<TypographyExtra, (node: SceneNode) => boolean>> = {
  direction: (node) => node.textDirection !== 'AUTO',
  'vertical-align': (node) => node.textAlignVertical !== 'TOP',
  'vertical-trim': (node) => node.leadingTrim !== 'NONE',
  truncation: (node) => node.textTruncation !== 'DISABLED' || node.maxLines !== null,
  lists: (node) =>
    node.textParagraphs.length > 0 ||
    node.hangingList ||
    node.listSpacing !== 0 ||
    node.paragraphSpacing !== 0 ||
    node.paragraphIndent !== 0 ||
    'paragraphSpacing' in node.boundVariables ||
    'paragraphIndent' in node.boundVariables
}

/** Which of the settings the simple panel leaves out the texts use, so that it shows them. */
export function typographyExtras(nodes: readonly SceneNode[]): ReadonlySet<TypographyExtra> {
  const used = new Set<TypographyExtra>()
  for (const node of nodes) {
    if (node.type !== 'TEXT') continue
    const styles: TextStyle[] = [node, ...node.styleRuns.map((run) => run.style)]
    for (const [name, holds] of Object.entries(STYLE_EXTRAS)) {
      if (styles.some(holds)) used.add(name as TypographyExtra)
    }
    for (const [name, holds] of Object.entries(TEXT_EXTRAS)) {
      if (holds(node)) used.add(name as TypographyExtra)
    }
  }
  return used
}
