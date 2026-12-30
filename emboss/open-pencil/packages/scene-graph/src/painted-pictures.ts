/**
 * An empty chunk that PNG readers pass over, right behind the header of every picture painted here.
 * It travels with the bytes, so a painted picture is known as one wherever it gets to: in someone
 * else's document on a board, or in a file that was opened again. Its name says that it is of no
 * concern to other programs, and that whoever changes the picture leaves it out.
 */
const PAINTED_CHUNK = Uint8Array.of(0, 0, 0, 0, 101, 109, 80, 88, 178, 184, 4, 204)

/** Where the first chunk behind the header of a PNG begins. */
const BEHIND_HEADER = 33

/** Whether an image was painted here, rather than brought into a document as a file. */
export const isPaintedPicture = (data: Uint8Array): boolean =>
  PAINTED_CHUNK.every((byte, i) => data[BEHIND_HEADER + i] === byte)

/** The PNG of a painted picture as `isPaintedPicture` knows it. */
export function asPaintedPicture(png: Uint8Array): Uint8Array {
  if (isPaintedPicture(png)) return png
  const marked = new Uint8Array(png.length + PAINTED_CHUNK.length)
  marked.set(png.subarray(0, BEHIND_HEADER))
  marked.set(PAINTED_CHUNK, BEHIND_HEADER)
  marked.set(png.subarray(BEHIND_HEADER), BEHIND_HEADER + PAINTED_CHUNK.length)
  return marked
}
