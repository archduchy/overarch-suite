import type { ParagraphBuilder } from '@open-pencil/canvaskit'
import type { FontVariation } from '@open-pencil/scene-graph'

import { shapedAdvancesSync } from '#core/text/font/glyphs'
import { laidOutText } from '#core/text/keycap'
import { TAB, TAB_SPACES } from '#core/text/tab'

/** A space's width in em where its font's own is not known. */
const FALLBACK_SPACE_EMS = 0.25

/** The type a tab is set in, and how to push its text style with other letter spacing. */
export interface TabStyle {
  family: string
  /** The face's key among the loaded fonts, as `faceStyleKey` gives it. */
  face: string
  fontSize: number
  letterSpacing: number
  variations: readonly FontVariation[] | undefined
  push: (letterSpacing: number) => void
}

/** The letter spacing that makes a space as wide as a tab. */
function tabLetterSpacing({ family, face, fontSize, letterSpacing, variations }: TabStyle): number {
  const space = shapedAdvancesSync(family, face, ' ', fontSize, variations)?.at(0)
  return letterSpacing + (TAB_SPACES - 1) * (space?.advance ?? fontSize * FALLBACK_SPACE_EMS)
}

/** Adds text in the style pushed last, each tab in it as a space that is as wide as a tab. */
export function addTextWithTabs(builder: ParagraphBuilder, text: string, tab: TabStyle): void {
  for (const [index, piece] of text.split(TAB).entries()) {
    if (index > 0) {
      tab.push(tabLetterSpacing(tab))
      builder.addText(laidOutText(TAB))
      builder.pop()
    }
    if (piece) builder.addText(laidOutText(piece))
  }
}
