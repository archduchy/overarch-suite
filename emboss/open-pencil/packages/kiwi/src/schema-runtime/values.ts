import { quote, UnwritableValueError } from './util'

export type RuntimeValue =
  | boolean
  | number
  | string
  | bigint
  | Uint8Array
  | RuntimeMessage
  | RuntimeValue[]
export type RuntimeMessage = { [name: string]: RuntimeValue }

/** What a field holds: a native type, or an enum, struct, or message of the schema. */
export const TYPE = {
  BOOL: 0,
  BYTE: 1,
  INT: 2,
  UINT: 3,
  FLOAT: 4,
  STRING: 5,
  INT64: 6,
  UINT64: 7,
  ENUM: 8,
  STRUCT: 9,
  MESSAGE: 10
} as const
export type TypeCode = (typeof TYPE)[keyof typeof TYPE]

/**
 * Told of each field a write leaves out, or leaves items out of, with the messages that field sits
 * in from the outermost to its own. The list is the writer's own, to be read at once.
 */
export type OnLeftOut = (field: string, within: readonly RuntimeMessage[]) => void

/** A value as an error can name it, which JSON alone cannot for every one. */
export const named = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' ? JSON.stringify(value) : typeof value

/** Whether a value has fields to write, which a list, bytes, or a plain value has not. */
export function isMessageLike(value: unknown): value is RuntimeMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !ArrayBuffer.isView(value)
  )
}

/** Throws for a plain value of the wrong kind, which a buffer would write as some other value. */
export function checkNativeValue(
  field: { readonly name: string; readonly type: TypeCode },
  value: unknown
): void {
  const kind = typeof value
  switch (field.type) {
    case TYPE.BOOL:
      if (kind === 'boolean' || kind === 'number') return
      break
    case TYPE.BYTE:
    case TYPE.INT:
    case TYPE.UINT:
    case TYPE.FLOAT:
      if (kind === 'number') return
      break
    case TYPE.STRING:
      if (kind === 'string') return
      break
    case TYPE.STRUCT:
      if (isMessageLike(value)) return
      break
    case TYPE.MESSAGE:
      // The defaults read of text properties are plain text, which has always been written as an
      // empty message.
      if (isMessageLike(value) || kind === 'string') return
      break
    default:
      // The buffer checks a 64-bit number itself, and an enum has a list of its names.
      return
  }
  throw new UnwritableValueError('Invalid value for field ' + quote(field.name))
}
