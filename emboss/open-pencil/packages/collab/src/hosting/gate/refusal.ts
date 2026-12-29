import type { FullReason } from '../size/budget'

/** Thrown while judging an edit that is refused, with why. */
export class RefusalError extends Error {
  override name = 'RefusalError'
}

export function refuse(why: string): never {
  throw new RefusalError(why)
}

/** Thrown while judging an edit the board has no room for, which is no wrong of the guest's. */
export class FullError extends RefusalError {
  override name = 'FullError'

  constructor(readonly reason: FullReason) {
    super('It does not fit on the board')
  }
}
