/**
 * Honest guests that lose their connection and keep editing, and two guests at once: nobody is
 * refused or reloaded, everyone holds the same layers, and the host saves a `.fig` with them.
 */
import { afterEach, describe, test } from 'bun:test'

import type { EditorStore } from '@/app/editor/session'

import {
  leaveAll,
  lost,
  missing,
  board,
  RED,
  kit,
  type Kit,
  inside,
  type Step,
  does,
  touch,
  picked,
  rm,
  det,
  comp,
  mk,
  type,
  BRAND,
  MODE,
  brand,
  race,
  type Table,
  races
} from '#tests/helpers/collab/honest/apart'

afterEach(leaveAll)

describe('a guest whose connection drops', () => {
  const offline: Record<string, (made: Kit, guest: EditorStore) => Step[][]> = {
    'component and instances': (k) => [
      [...touch([k.loose, k.card.body], 140), type(k.text, 'Host words')],
      [comp(k.loose, k.text), mk(k.card.id), mk(k.icon.id, k.frame)]
    ],
    'detach, delete and undo': (k) => [
      [...touch([k.card.body, k.other.body], 130), mk(k.other.id)],
      [
        det(k.inst),
        rm(k.card.body),
        (s) => s.undoAction(),
        rm(k.other.id),
        (s) => s.undoAction(),
        rm(k.second)
      ]
    ],
    'deletes a component in use': (k) => [
      [mk(k.icon.id), mk(k.card.id), ...touch([k.nested], 50)],
      [rm(k.icon.id)]
    ],
    'texts against delete and detach': (k, guest) => [
      [det(k.inst), rm(k.text), ...touch([k.card.title], 90)],
      [
        type(k.card.title, 'New title'),
        type(inside(guest, k.inst, 'Title'), 'Mine'),
        type(k.text, 'Guest words')
      ]
    ],
    variables: (k) => [
      [rm(k.loose), ...touch([k.card.body], 120)],
      [
        ...brand,
        (s) => s.bindVariable(k.loose, 'fills/0/color', BRAND),
        (s) => s.bindVariable(k.card.body, 'fills/0/color', BRAND),
        (s) => s.updateVariableValue(BRAND, MODE, { r: 0, g: 0, b: 1, a: 1 })
      ]
    ]
  }

  test.each(Object.entries(offline))('%s', async (_name, scripts) => {
    const b = await board(kit)
    b.guest.updateNodeWithUndo(b.made.loose, { fills: [RED] })
    b.guest.updateNodeWithUndo(b.made.card.body, { fills: [RED] })
    await b.settle()
    const script = scripts(b.made, b.guest)
    await b.guests[0].off()
    const { card, inst, loose, text } = b.made
    const involved = [card.id, card.body, inst, loose, text]
    await race(b, script, involved, { back: () => b.guests[0].put() })
  })

  /** Both edit while the guest's connection keeps dropping; `check` judges the saved file. */
  async function onAndOff(check: typeof lost) {
    const b = await board(kit)
    const { card, loose, text, frame } = b.made
    const host = [
      mk(card.id),
      ...touch([card.body, loose], 111),
      type(text, 'One'),
      mk(card.id, frame)
    ]
    const guest = [
      mk(b.made.icon.id, card.id),
      comp(loose),
      type(card.title, 'Two'),
      rm(card.body),
      (s: EditorStore) => s.undoAction()
    ]
    for (let i = 0; i < 5; i++) {
      host[i](b.host)
      guest[i](b.guest)
      if (i % 2 === 0) b.guests[0].pull()
      await Bun.sleep(i)
    }
    await b.guests[0].put()
    await b.sound({ check })
  }

  test('drops and comes back again and again while both edit', () => onAndOff(missing))

  // Fault of the live editor, not of saving: instances are not synced after a remote change to
  // their component's layers (`graph-sync.ts` syncs only new instances), so the host's live
  // instances show red fills their component no longer has, with no override. Steps are those of
  // the test above: the guest renames and deletes layers of Card while offline, and undoes.
  test.todo('after drops, the file holds each layer exactly as the live document shows it', () =>
    onAndOff(lost))
})

const threeWay: Table<Kit> = {
  'instance, layer delete, detach': (k) => [[mk(k.card.id)], [rm(k.card.body)], [det(k.inst)]],
  'delete against instance': (k) => [touch([k.loose], 120), [rm(k.other.id)], [mk(k.other.id)]],
  'detach against swap': (k) => [
    touch([k.inst], 130),
    [det(k.inst)],
    [(s) => s.swapInstances([k.inst], k.other.id)]
  ],
  'both make a component': (k) => [
    touch([k.loose], 120),
    [comp(k.loose, k.text)],
    [comp(k.loose, k.text)]
  ],
  'both detach': (k) => [touch([k.card.body], 120), [det(k.inst)], [det(k.inst)]],
  'both delete': (k) => [[mk(k.card.id)], [rm(k.card.id)], [rm(k.card.id)]],
  'swap against delete': (k) => [
    touch([k.loose], 120),
    [(s) => s.swapInstances([k.inst], k.other.id)],
    [rm(k.other.id)]
  ],
  'variants against delete': (k) => [
    [mk(k.other.id)],
    [picked([k.card.id, k.other.id], (s) => s.createComponentSetFromComponents())],
    [rm(k.other.id)]
  ],
  'move into a deleted frame': (k) => [
    touch([k.loose], 120),
    [(s) => s.reparentNodes([k.loose], k.frame)],
    [rm(k.frame)]
  ]
}

describe('two guests and the host at once', () => {
  races(threeWay, kit, (k) => [k.card.id, k.card.body, k.other.id, k.inst, k.loose, k.frame], {
    guests: 2
  })

  test('both guests drop, edit apart, and come back one after the other', async () => {
    const b = await board(kit, 2)
    const { card, inst, loose, other } = b.made
    const [one, two] = b.guests
    await one.off()
    await two.off()
    does(one.store, [rm(card.body), mk(other.id), comp(loose)])
    does(two.store, [det(inst), mk(card.id), ...touch([card.body, loose], 140)])
    does(b.host, [mk(card.id), type(card.title, 'While away')])
    await one.put()
    await two.put()
    await b.sound()
  })
})
