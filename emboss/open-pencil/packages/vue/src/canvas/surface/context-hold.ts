/**
 * WebGL contexts given back to the browser while their canvas is hidden or gone, and taken back
 * when it shows again. A page may hold only a few, 16 in Chromium; past that the browser takes the
 * oldest away, which may be the editor's own. Letting go of every reference is not enough: a
 * context lives on until its canvas is garbage collected.
 */

interface GivenBack {
  extension: WEBGL_lose_context
  /** The browser has said the context is gone; until then it takes no request for it. */
  lost: boolean
  /** The browser was asked for it and has not answered. */
  asked: boolean
  /** Called with the context back, or null while nobody wants it. */
  ready: (() => void) | null
  stop: () => void
}

const givenBack = new WeakMap<HTMLCanvasElement, GivenBack>()

function askAgain(away: GivenBack): void {
  if (!away.lost || away.asked) return
  away.asked = true
  away.extension.restoreContext()
}

/**
 * Gives the context of a canvas that has drawn with WebGL back to the browser. Doing it again, or
 * for a context the browser took itself, changes nothing.
 */
export function giveBackWebGLContext(canvas: HTMLCanvasElement): void {
  const before = givenBack.get(canvas)
  if (before) {
    before.ready = null
    return
  }
  const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
  const extension = context?.isContextLost() ? null : context?.getExtension('WEBGL_lose_context')
  if (!extension) return

  const onLost = (event: Event) => {
    // Only a loss whose default is prevented can be restored.
    event.preventDefault()
    away.lost = true
    if (away.ready) askAgain(away)
  }
  const onRestored = () => {
    away.lost = false
    away.asked = false
    if (!away.ready) {
      // Hidden again since it was asked for.
      extension.loseContext()
      return
    }
    away.stop()
    away.ready()
  }
  const away: GivenBack = {
    extension,
    lost: false,
    asked: false,
    ready: null,
    stop: () => {
      givenBack.delete(canvas)
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
    }
  }
  givenBack.set(canvas, away)
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)
  extension.loseContext()
}

/**
 * Calls `ready` once `canvas` can draw with WebGL: at once unless its context was given back, and
 * never where it is given back again first.
 */
export function takeBackWebGLContext(canvas: HTMLCanvasElement, ready: () => void): void {
  const away = givenBack.get(canvas)
  if (!away) {
    ready()
    return
  }
  away.ready = ready
  askAgain(away)
}
