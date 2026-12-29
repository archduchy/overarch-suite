import { expect, fn, userEvent, within } from 'storybook/test'

import type { BoardConnection } from '@open-pencil/collab/hosting'

import preview from '#storybook/preview'

import RoomScreen from './RoomScreen.vue'

type Args = { hostName: string; connection: BoardConnection; onLeave: () => void }

const meta = preview.type<{ args: Args }>().meta({
  title: 'App/Collaboration/Room Screen',
  component: RoomScreen,
  tags: ['autodocs'],
  args: { hostName: 'Ana', connection: 'live', onLeave: fn() },
  render: (args) => ({
    components: { RoomScreen },
    setup: () => ({ args }),
    template: '<div class="relative h-120 bg-canvas"><RoomScreen v-bind="args" /></div>'
  })
})

export const Receiving = meta.story()

export const Reconnecting = meta.story({ args: { connection: 'reconnecting' } })

export const HostOffline = meta.story({ args: { connection: 'host-offline' } })

export const Leave = meta.story({
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Leave board' }))
    await expect(args.onLeave).toHaveBeenCalledOnce()
  }
})
