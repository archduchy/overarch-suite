import { ByteBuffer } from './bb'
import type { RuntimeCodec } from './interpreter'
import type { OnLeftOut, RuntimeMessage } from './values'

/** A message of `type` written with what the schema can hold of it (`encodeWritable`). */
export function encodeWritable(
  codec: Pick<RuntimeCodec, 'schema'>,
  type: string,
  message: unknown,
  onLeftOut?: OnLeftOut
): Uint8Array {
  const { schema } = codec
  const bb = new ByteBuffer()
  schema.encodeWritable(schema.definition(type), message as RuntimeMessage, bb, onLeftOut)
  return bb.toUint8Array()
}
