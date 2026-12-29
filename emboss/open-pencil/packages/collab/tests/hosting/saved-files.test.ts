import { afterEach, expect, test } from 'bun:test'

import { createBoards, type Boards } from '#collab-tests/hosting/boards'
import { fields, guestOf, inFile, opensInFile, shader } from '#collab-tests/hosting/edits'
import type * as Y from 'yjs'

/** What opening a saved file reads differently than it is spelled at first sight. */
type Case = [what: string, change: (doc: Y.Doc, box: string) => void]

let boards: Boards | null = null
afterEach(async () => {
  await boards?.close()
  boards = null
})

const REFUSED: Case[] = [
  [
    'a known page opened by a timer whose action says it is a click',
    (doc, box) =>
      fields(doc, 'nodes', box).set('interactions', [
        {
          id: 'x',
          trigger: { type: 'AFTER_TIMEOUT', delay: 0 },
          actions: [
            {
              type: 'OTHER',
              kind: 'X',
              data: {
                ...opensInFile('https://known.example/'),
                event: { interactionType: 'ON_CLICK' }
              }
            }
          ]
        }
      ])
  ],
  [
    'a known page that a timer a file held opens, with a click around and inside it',
    (doc, box) =>
      fields(doc, 'nodes', box).set(
        'source',
        inFile({
          symbolOverrides: [
            {
              event: { interactionType: 'ON_CLICK' },
              prototypeInteractions: [
                {
                  event: { interactionType: 'AFTER_TIMEOUT' },
                  actions: [
                    {
                      ...opensInFile('https://known.example/'),
                      event: { interactionType: 'ON_CLICK' }
                    }
                  ]
                }
              ]
            }
          ]
        })
      )
  ],
  ...(['pluginId', 'pluginID'] as const).map((decoy): Case => [
    `a shader a file held, with another plugin as its ${decoy}`,
    (doc, box) =>
      fields(doc, 'nodes', box).set(
        'source',
        inFile({
          symbolOverrides: [
            {
              pluginData: shader('https://x.example/a.png').map(({ pluginId, ...entry }) => ({
                ...entry,
                pluginId,
                pluginID: pluginId,
                [decoy]: 'other'
              }))
            }
          ]
        })
      )
  ])
]

test.each(REFUSED)('a guest may not add %s', async (_what, change) => {
  boards = createBoards()
  const ann = await boards.host()
  const { id } = ann.draw('Box', {
    interactions: [
      {
        id: 'i',
        trigger: { type: 'ON_CLICK' },
        actions: [{ type: 'URL', url: 'https://known.example/' }]
      }
    ]
  })
  await Promise.resolve()
  const sam = guestOf(ann.room().ydoc)
  expect(sam.judge(sam.edit((doc) => change(doc, id))).kind).toBe('refused')
})
