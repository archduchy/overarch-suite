import { isEqual } from 'es-toolkit/predicate'
import * as Y from 'yjs'

import { NewContainer, type Removal, type Write } from './update'

/** The keys from a part of the document down to a container; none for the part itself. */
type ContainerPath = readonly (string | undefined)[]
export const pathOf = (change: Removal): ContainerPath => change.place.path

/** Judges changes to one part of the document; each says what is wrong with one, or null. */
export interface Rule {
  write: (change: Write, path: ContainerPath) => string | null
  remove: (change: Removal, path: ContainerPath) => string | null
}

/** What a refused edit is told, where several rules tell the same. */
export const WRONG_PLACE = 'It changes something guests cannot change'
export const WRONG_VALUE = 'It holds a value of the wrong kind'
export const UNSTORABLE = 'It holds a value no file can keep'

export const never = () => WRONG_PLACE
export const unless = (fine: boolean, why = WRONG_VALUE) => (fine ? null : why)

export const isMap = (value: unknown) => value instanceof NewContainer && value.shape === 'map'
export const isContainer = (value: unknown) =>
  value instanceof NewContainer || value instanceof Y.AbstractType
/** Whether a write leaves things as they are, as sending a value again does. */
export const isSame = ({ value, now }: Write) =>
  !isContainer(value) && now !== undefined && !isContainer(now) && isEqual(value, now)
