/** The character the Tab key types into plain text. */
export const TAB = '\t'

/** How many spaces of its font a tab is as wide as. */
export const TAB_SPACES = 4

/**
 * Text with each tab as a space, as long in UTF-16 and UTF-8. Fonts have no glyph for a tab, which
 * would draw as a missing one; whoever lays the text out gives the space a tab's width.
 */
export function tabsAsSpaces(text: string): string {
  return text.replaceAll(TAB, ' ')
}
