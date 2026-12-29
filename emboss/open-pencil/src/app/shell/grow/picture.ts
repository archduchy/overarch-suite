/** What would let a test, a script, or a screen reader take the picture for the thing itself. */
const IDENTITY = ['id', 'role', 'data-test-id', 'data-slot', 'aria-labelledby', 'tabindex']

type Leaving = 'chrome-shrink' | 'chrome-fade-out' | 'chrome-toast-out'

/**
 * Puts what the page just took out back where it was, as a picture: nothing in it takes the
 * pointer, a key, or focus from its first frame, and nothing finds it by name. `leave` plays its
 * way out on `moving`, itself or a part of it, and takes it away for good.
 */
export function pictureOf(node: HTMLElement, parent: Element, before: Node | null) {
  for (const element of [node, ...node.querySelectorAll('*')])
    for (const name of IDENTITY) element.removeAttribute(name)
  node.inert = true
  node.setAttribute('aria-hidden', 'true')
  node.style.pointerEvents = 'none'
  const next = before?.parentNode === parent ? before : null
  if (next instanceof Element || next instanceof CharacterData) next.before(node)
  else parent.append(node)

  function leave(moving: HTMLElement, name: Leaving): void {
    moving.style.animation = `${name} var(--chrome-close) var(--chrome-ease) forwards`
    const animation = moving.getAnimations().at(0)
    if (!animation) {
      node.remove()
      return
    }
    // A cancelled animation, such as one of a hidden page, ends the picture too.
    void animation.finished.catch(() => null).finally(() => node.remove())
  }

  return { leave }
}
