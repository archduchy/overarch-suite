import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import * as v from 'valibot'

/** What a message may be made of. */
export type Packable =
  | string
  | number
  | boolean
  | null
  | Uint8Array
  | Packable[]
  | { [key: string]: Packable | undefined }

export function packMessage(message: Packable): Uint8Array {
  return encoding.encode((encoder) => encoding.writeAny(encoder, message))
}

/** Reads a message someone sent; null for anything `schema` does not describe. */
export function unpackMessage<T>(schema: v.GenericSchema<unknown, T>, bytes: Uint8Array): T | null {
  try {
    const parsed = v.safeParse(schema, decoding.readAny(decoding.createDecoder(bytes)))
    return parsed.success ? parsed.output : null
  } catch {
    return null
  }
}

/** Bytes of one length, or of at most `max`. */
export const bytesSchema = (length: number) => v.pipe(v.instance(Uint8Array), v.length(length))
export const bytesUpToSchema = (max: number) => v.pipe(v.instance(Uint8Array), v.maxLength(max))
