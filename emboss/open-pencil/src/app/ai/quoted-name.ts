/** The longest name worth repeating; a longer one is cut, as a file or guest can choose any. */
const MAX_NAME = 80

/**
 * A name as a text for an agent repeats it: quoted, on one line, and cut short, so what a file or
 * another person named something reads as that name and never as part of the text around it.
 */
export function quotedName(name: string): string {
  const letters = Array.from(name)
  return JSON.stringify(
    letters.length > MAX_NAME ? `${letters.slice(0, MAX_NAME).join('')}…` : name
  )
}
