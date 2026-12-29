<script setup lang="ts">
import { computed } from 'vue'

import type { BoardHost, BoardHostState, BoardPerson, BoardRole } from '@open-pencil/collab/hosting'
import { useMessages } from '@open-pencil/vue/i18n'

import { replaceLink } from '@/app/collab/hosting/host/actions'
import { fullPercent } from '@/app/collab/hosting/host/news'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppCopyButton from '@/components/ui/button/AppCopyButton.vue'
import IconButton from '@/components/ui/button/IconButton.vue'
import Tip from '@/components/ui/overlay/Tip.vue'
import AppSelect from '@/components/ui/select/AppSelect.vue'
import AppSwitch from '@/components/ui/toggle/AppSwitch.vue'

import { boardPanel, roomStatus } from './ui'

/**
 * The Share panel of a board hosted here: its link, who waits, who is on it and what they may do,
 * how newcomers are let in, and how full the board is once that matters. The link is only copied, never shown.
 */
const { host, state, name } = defineProps<{
  host: BoardHost
  state: BoardHostState
  /** The host's own name, as guests see it. */
  name: string
}>()
const emit = defineEmits<{ stop: []; makeRoom: []; remove: [person: BoardPerson] }>()

const common = useMessages('common')
const messages = useMessages('collaboration')
const hosting = useMessages('collaboration/hosting')
const ui = boardPanel()
const status = roomStatus()

const roles = computed(() => [
  { value: 'edit' as const, label: hosting.value.canEdit },
  { value: 'view' as const, label: hosting.value.canView }
])
const here = computed(() => state.people.filter((person) => person.presence === 'here').length)
const line = computed(() => {
  if (state.phase === 'starting') {
    return { status: 'connecting', text: hosting.value.hostingStarting }
  }
  if (state.phase === 'unreachable') {
    return { status: 'unreachable', text: hosting.value.hostingUnreachable }
  }
  return here.value > 0
    ? { status: 'live', text: hosting.value.hostingWith(here.value) }
    : { status: 'alone', text: hosting.value.hostingAlone }
})
const size = computed(() => {
  const { level, fullness } = state.size
  if (level === 'ok') return null
  return level === 'full'
    ? { text: hosting.value.sizeFull, note: hosting.value.sizeFullNote }
    : {
        text: hosting.value.sizeNearlyFull({ percent: fullPercent(fullness) }),
        note: hosting.value.sizeNearlyFullNote
      }
})
const door = computed({ get: () => state.door, set: (on: boolean) => host.setDoor(on) })
const defaultRole = computed({
  get: () => state.defaultRole,
  set: (role: BoardRole) => host.setDefaultRole(role)
})
const guestsKeepCopy = computed({
  get: () => state.guestsMayKeepCopy,
  set: (allowed: boolean) => host.setGuestsMayKeepCopy(allowed)
})
</script>

<template>
  <div :class="ui.root()" data-test-id="hosted-board">
    <p
      :class="status.root({ class: 'mb-0' })"
      :data-status="line.status"
      data-test-id="collab-room-status"
      role="status"
    >
      <span :class="status.dot()" aria-hidden="true" />
      {{ line.text }}
    </p>
    <AppCopyButton
      :value="state.link"
      :label="messages.copyLink"
      :copied-label="messages.linkCopied"
      size="md"
      color="primary"
      variant="solid"
      class="w-full"
      data-test-id="collab-copy-link"
    />

    <section v-if="state.waiting.length" :class="ui.section()" data-test-id="board-waiting">
      <h3 :class="ui.sectionTitle()">{{ hosting.waitingTitle }}</h3>
      <ul :class="ui.list()">
        <li v-for="person in state.waiting" :key="person.id" :class="ui.row()">
          <span :class="ui.person()">
            <span :class="ui.name()">{{ person.name }}</span>
          </span>
          <span :class="ui.controls()">
            <AppButton variant="ghost" @click="host.decline(person.id)">
              {{ hosting.decline }}
            </AppButton>
            <AppButton color="primary" variant="solid" @click="host.admit(person.id)">
              {{ hosting.letIn }}
            </AppButton>
          </span>
        </li>
      </ul>
    </section>

    <section
      v-if="size"
      :class="ui.section()"
      data-test-id="board-size"
      :data-level="state.size.level"
    >
      <h3 :class="ui.sectionTitle()">{{ hosting.sizeTitle }}</h3>
      <div :class="ui.setting()">
        <span>{{ size.text }}</span>
        <Tip :label="hosting.makeRoomNote" side="bottom">
          <AppButton
            variant="outline"
            class="shrink-0"
            data-test-id="board-make-room"
            @click="emit('makeRoom')"
          >
            {{ hosting.makeRoom }}
          </AppButton>
        </Tip>
      </div>
      <p :class="ui.note()">{{ size.note }}</p>
    </section>

    <section :class="ui.section()" data-test-id="board-people">
      <h3 :class="ui.sectionTitle()">{{ hosting.peopleTitle }}</h3>
      <ul :class="ui.list()">
        <li :class="ui.row()">
          <span :class="ui.person()">
            <span :class="ui.name()">{{ name }} ({{ common.youSuffix }})</span>
          </span>
          <span :class="ui.detail()">{{ hosting.hostRole }}</span>
        </li>
        <li
          v-for="person in state.people"
          :key="person.id"
          :class="ui.row()"
          data-test-id="board-person"
        >
          <span :class="ui.person()">
            <span :class="ui.name()">{{ person.name }}</span>
            <span v-if="person.presence === 'away'" :class="ui.detail()">
              {{ hosting.personAway }}
            </span>
          </span>
          <span :class="ui.controls()">
            <AppSelect
              :model-value="person.role"
              :options="roles"
              :label="hosting.roleOf({ name: person.name })"
              @update:model-value="host.setRole(person.id, $event)"
            />
            <IconButton
              :label="hosting.removePerson({ name: person.name })"
              data-test-id="board-remove-person"
              @click="emit('remove', person)"
            >
              <icon-lucide-x class="size-3.5" />
            </IconButton>
          </span>
        </li>
      </ul>
    </section>

    <section :class="ui.section()">
      <div :class="ui.setting()">
        <span class="shrink-0">{{ hosting.newcomersTitle }}</span>
        <AppSelect
          v-model="defaultRole"
          :options="roles"
          :label="hosting.newcomersTitle"
          :ui="{ trigger: 'w-auto' }"
        />
      </div>
      <div :class="ui.setting()">
        <span aria-hidden="true">{{ hosting.askBeforeJoining }}</span>
        <AppSwitch v-model="door" :label="hosting.askBeforeJoining" data-test-id="board-door" />
      </div>
      <div :class="ui.setting()">
        <span aria-hidden="true">{{ hosting.guestsKeepCopy }}</span>
        <AppSwitch
          v-model="guestsKeepCopy"
          :label="hosting.guestsKeepCopy"
          data-test-id="board-keep-copy"
        />
      </div>
      <p :class="ui.note()">{{ hosting.guestsKeepCopyNote }}</p>
    </section>

    <div :class="ui.footer()">
      <Tip :label="hosting.newLinkNote" side="bottom">
        <AppButton variant="ghost" data-test-id="board-new-link" @click="replaceLink(host)">
          {{ hosting.newLink }}
        </AppButton>
      </Tip>
      <AppButton variant="outline" data-test-id="board-stop-hosting" @click="emit('stop')">
        {{ hosting.stopHosting }}
      </AppButton>
    </div>
  </div>
</template>
