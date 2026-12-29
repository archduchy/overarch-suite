import { beforeAll, describe, expect, test } from 'bun:test'

import { encodeWholeRecord } from '#fig/archive/whole-records'
import { assertRecordCount, encodeWholeMessage, type FigLeftOutValue } from '#fig/index'

import { getCompiledSchema, initCodec } from '@open-pencil/kiwi/fig/codec'
import { guid } from '@open-pencil/test-support/fig/guid'

const layer = (localID: number, fields: Record<string, unknown> = {}) => ({
  guid: guid(localID),
  type: 'FRAME',
  name: `Layer ${localID}`,
  ...fields
})

const message = (fields: Record<string, unknown>) => ({
  type: 'NODE_CHANGES',
  nodeChanges: [layer(1), layer(2)],
  blobs: [{ bytes: new Uint8Array([1]) }],
  ...fields
})

describe('writing records whole', () => {
  beforeAll(() => initCodec())

  test('leaves out a value of a record and says whose it was', () => {
    const codec = getCompiledSchema()
    const leftOut: FigLeftOutValue[] = []
    const written = encodeWholeMessage(
      codec,
      message({
        nodeChanges: [layer(1), layer(2, { opacity: 'half', size: { x: 'wide', y: 2 } })]
      }),
      leftOut
    )
    expect(leftOut).toEqual([
      { name: 'Layer 2', field: 'opacity' },
      { name: 'Layer 2', field: 'size' }
    ])
    expect(codec.decodeMessage(written)).toMatchObject({ nodeChanges: [layer(1), layer(2)] })
  })

  test.each([
    ['a record that is none', { nodeChanges: [layer(1), 5] }],
    ['the list of records', { nodeChanges: 5 }],
    ['a record without its place', { nodeChanges: [layer(1, { guid: 5 })] }],
    ['a record without its type', { nodeChanges: [layer(1, { type: 'NO_SUCH_TYPE' })] }],
    ['a blob that is none', { blobs: [{ bytes: new Uint8Array([1]) }, 5] }],
    ['a blob without its bytes', { blobs: [{ bytes: 5 }] }],
    ['the list of blobs', { blobs: 5 }]
  ])('fails rather than leaving out %s', (_what, fields) => {
    expect(() => encodeWholeMessage(getCompiledSchema(), message(fields), [])).toThrow(
      'cannot be saved whole'
    )
  })

  test('fails for a single record that would lose its place', () => {
    const codec = getCompiledSchema()
    const leftOut: FigLeftOutValue[] = []
    encodeWholeRecord(codec, 'NodeChange', layer(1, { opacity: 'half' }), leftOut)
    expect(leftOut).toEqual([{ name: 'Layer 1', field: 'opacity' }])
    expect(() => encodeWholeRecord(codec, 'NodeChange', layer(1, { guid: 5 }), [])).toThrow(
      'cannot be saved whole'
    )
  })

  test('counts the records a written message says it holds', () => {
    const codec = getCompiledSchema()
    const written = codec.encodeMessage(message({}))
    expect(() => assertRecordCount(codec, written, 2)).not.toThrow()
    expect(() => assertRecordCount(codec, written, 3)).toThrow('wrote 2 records instead of 3')
    expect(() => assertRecordCount(codec, written.subarray(0, -1), 2)).toThrow('The save wrote')
    const empty = codec.encodeMessage({ type: 'NODE_CHANGES' })
    expect(() => assertRecordCount(codec, empty, 2)).toThrow('wrote 0 records instead of 2')
  })
})
