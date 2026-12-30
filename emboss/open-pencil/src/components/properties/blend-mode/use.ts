export function commitDiscretePropertyListChange(flush: () => void, update: () => void): void {
  update()
  flush()
}
