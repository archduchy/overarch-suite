import { expect, fn, userEvent, within } from 'storybook/test'

import preview from '#storybook/preview'

import BoardNotice from './BoardNotice.vue'
import type { BoardNoticeState } from './notice'

type Args = { notice: BoardNoticeState; onLeave: () => void; onDismiss: () => void }

const meta = preview.type<{ args: Args }>().meta({
  title: 'App/Collaboration/Board Notice',
  component: BoardNotice,
  tags: ['autodocs'],
  args: { notice: { kind: 'copy', reason: 'ended' }, onLeave: fn(), onDismiss: fn() },
  render: (args) => ({
    components: { BoardNotice },
    setup: () => ({ args }),
    template: '<div class="relative h-40 bg-canvas"><BoardNotice v-bind="args" /></div>'
  })
})

export const KeptCopy = meta.story({
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Dismiss' }))
    await expect(args.onDismiss).toHaveBeenCalledOnce()
  }
})

export const Reconnecting = meta.story({
  args: {
    notice: {
      kind: 'connection',
      connection: 'reconnecting',
      hostName: 'Ana',
      mayKeepCopy: true
    }
  }
})

export const HostOffline = meta.story({
  args: {
    notice: {
      kind: 'connection',
      connection: 'host-offline',
      hostName: 'Ana',
      mayKeepCopy: false
    }
  },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Leave board' }))
    await expect(args.onLeave).toHaveBeenCalledOnce()
  }
})
