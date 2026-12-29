import { fn } from 'storybook/test'
import { ref } from 'vue'

import preview from '#storybook/preview'

import SaveToDialog from './SaveToDialog.vue'
import type { SaveDestination, SaveToState } from './types'

type Args = {
  destinations: SaveDestination[]
  state: SaveToState
  destination: string
  onSave: () => void
}

const local: SaveDestination = {
  key: 's3-compatible/studio/',
  location: { providerId: 's3-compatible', profileId: 'studio' },
  label: 'studio-designs'
}
const archive: SaveDestination = {
  key: 's3-compatible/archive/',
  location: { providerId: 's3-compatible', profileId: 'archive' },
  label: 'studio-archive'
}

const meta = preview.type<{ args: Args }>().meta({
  title: 'App/Home/Save To Dialog',
  tags: ['autodocs'],
  args: {
    destinations: [local, archive],
    state: { kind: 'ready' },
    destination: local.key,
    onSave: fn()
  },
  render: (args) => ({
    components: { SaveToDialog },
    setup: () => ({ args, name: ref('Onboarding flow'), destination: ref(args.destination) }),
    template: `
      <div class="h-170">
        <SaveToDialog :open="true" v-model:name="name" v-model:destination="destination" :destinations="args.destinations" :state="args.state" @save="args.onSave" />
      </div>`
  })
})

export const ChooseBucket = meta.story()
export const OneBucket = meta.story({ args: { destinations: [local] } })
export const Uploading = meta.story({
  args: { state: { kind: 'saving', sentBytes: 14.2 * 1024 ** 2, totalBytes: 38.5 * 1024 ** 2 } }
})
export const Offline = meta.story({ args: { state: { kind: 'error', reason: 'offline' } } })
export const Unavailable = meta.story({ args: { state: { kind: 'error', reason: 'unavailable' } } })
