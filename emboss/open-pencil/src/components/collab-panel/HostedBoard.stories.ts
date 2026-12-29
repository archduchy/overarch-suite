import { expect, fn, userEvent, within } from 'storybook/test'

import type { BoardHost, BoardHostState, BoardPerson } from '@open-pencil/collab/hosting'

import preview from '#storybook/preview'

import HostedBoard from './HostedBoard.vue'

const state: BoardHostState = {
  phase: 'open',
  link: 'emboss://join/1/example',
  door: true,
  defaultRole: 'edit',
  guestsMayKeepCopy: true,
  people: [
    { id: 'ana', name: 'Ana', role: 'edit', presence: 'here', clientId: 1, share: 0.1 },
    {
      id: 'ben',
      name: 'Benjamin with a name that does not fit',
      role: 'view',
      presence: 'away',
      clientId: null,
      share: 0
    }
  ],
  waiting: [{ id: 'cleo', name: 'Cleo', since: 0 }],
  size: { fullness: 0.1, level: 'ok' }
}

const admit = fn()
const setGuestsMayKeepCopy = fn()
const host: BoardHost = {
  roomId: 'example',
  state: () => state,
  onChange: () => () => undefined,
  onEvent: () => () => undefined,
  joinRoom: fn<BoardHost['joinRoom']>(),
  setDoor: fn(),
  setDefaultRole: fn(),
  setGuestsMayKeepCopy,
  setRole: fn(),
  admit,
  decline: fn(),
  remove: async () => undefined,
  replaceLink: async () => '',
  layersAddedBy: () => [],
  setName: fn(),
  stop: async () => undefined
}

type Args = {
  host: BoardHost
  state: BoardHostState
  name: string
  onStop: () => void
  onMakeRoom: () => void
  onRemove: (person: BoardPerson) => void
}

const meta = preview.type<{ args: Args }>().meta({
  title: 'App/Collaboration/Hosted Board',
  component: HostedBoard,
  tags: ['autodocs'],
  args: { host, state, name: 'Dana', onStop: fn(), onMakeRoom: fn(), onRemove: fn() },
  render: (args) => ({
    components: { HostedBoard },
    setup: () => ({ args }),
    template: '<div class="w-80 bg-panel p-3"><HostedBoard v-bind="args" /></div>'
  })
})

export const WithPeople = meta.story({
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Let in' }))
    await expect(admit).toHaveBeenCalledWith('cleo')
    await userEvent.click(canvas.getByRole('switch', { name: 'Guests may keep a copy' }))
    await expect(setGuestsMayKeepCopy).toHaveBeenCalledWith(false)
    await userEvent.click(canvas.getByRole('button', { name: 'Remove Ana' }))
    await expect(args.onRemove).toHaveBeenCalledWith(state.people[0])
    await expect(canvas.queryByTestId('board-size')).toBeNull()
  }
})

export const Alone = meta.story({ args: { state: { ...state, people: [], waiting: [] } } })

export const NearlyFull = meta.story({
  args: { state: { ...state, size: { fullness: 0.86, level: 'near' } } },
  play: async ({ args, canvasElement }) => {
    await userEvent.click(within(canvasElement).getByTestId('board-make-room'))
    await expect(args.onMakeRoom).toHaveBeenCalledOnce()
  }
})

export const Full = meta.story({
  args: { state: { ...state, waiting: [], size: { fullness: 1.3, level: 'full' } } }
})

export const Unreachable = meta.story({
  args: { state: { ...state, phase: 'unreachable', people: [], waiting: [] } }
})
