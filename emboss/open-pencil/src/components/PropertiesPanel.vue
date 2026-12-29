<script setup lang="ts">
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { tv } from 'tailwind-variants'
import { computed, useId, watchEffect } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { useMessages } from '@open-pencil/vue/i18n'

import { useAIChat } from '@/app/ai/chat/use'
import { isViewOnlyBoard } from '@/app/collab/hosting/boards'
import { joinedBoard } from '@/app/collab/hosting/guest'
import { isVersionHistoryOpen } from '@/app/document/versions'
import { ownEditorStore, useEditorStore } from '@/app/editor/active-store'
import { countIssues } from '@/app/editor/design-check/issues'
import { canPrototype } from '@/app/editor/prototype/open'
import { useSimpleMode } from '@/app/editor/simple'
import ChatPanel from '@/components/chat/ChatPanel.vue'
import SimpleBackBar from '@/components/simple/SimpleBackBar.vue'
import SimpleBar from '@/components/simple/SimpleBar.vue'
import propertiesTabsTheme from '@/theme/panel/properties-tabs'

import CodePanel from './CodePanel.vue'
import CommentsPanel from './comments/CommentsPanel.vue'
import DesignCheckPanel from './design-check/DesignCheckPanel.vue'
import DesignPanel from './DesignPanel.vue'
import ZoomDropdown from './editor/ZoomDropdown.vue'
import InspectPanel from './inspect/InspectPanel.vue'
import MotionPanel from './motion/panel/MotionPanel.vue'
import PrototypePanel from './prototype/PrototypePanel.vue'
import AnimatePanel from './slides/animate/AnimatePanel.vue'
import VersionHistoryPanel from './versions/VersionHistoryPanel.vue'

const propertiesTabs = tv(propertiesTabsTheme)

const { activeTab } = useAIChat()
const panels = useMessages('panels')
const checkMessages = useMessages('design-check')
const slideMessages = useMessages('slides')
const motionMessages = useMessages('panels/motion')
const prototypeMessages = useMessages('prototype')
const hosting = useMessages('collaboration/hosting')
const store = useEditorStore()

const tabStyles = propertiesTabs()
/** The Comment tool turns the sidebar into the comments list, as in Figma; the tabs keep their state. */
const commenting = computed(() => store.state.activeTool === 'COMMENT')
/** Version history takes the sidebar while it is open, for the document and a version alike. */
const history = computed(() => isVersionHistoryOpen(store))
/** Inspecting shows the selected layer's values in place of the tabs, as Dev Mode does. */
const inspecting = computed(() => resolveEditorProfile(store.state).inspecting)

/** Someone else's board this person may only look at: the panel shows values and edits nothing. */
const viewing = computed(() => isViewOnlyBoard(store))
const hostName = computed(() => joinedBoard(ownEditorStore(store))?.me.value.hostName ?? '')

/** Whether the document has design lint: a board has none, as FigJam has none. */
const lints = computed(() => !viewing.value && resolveEditorProfile(store.state).lint)
/** Whether the document is a deck, whose slides and layers animate. */
const animates = computed(() => !viewing.value && resolveEditorProfile(store.state).filmstrip)
/** Whether layers can be given motion here; a deck animates on its Animate tab, in its place. */
const moves = computed(() => !viewing.value && !resolveEditorProfile(store.state).filmstrip)
/** Whether the document's frames link into prototypes: a design's do. */
const prototypes = computed(() => !viewing.value && canPrototype(store))
// A board opened on the Lint tab, a design on the Animate tab, or a viewer on any that edits,
// shows Design instead.
watchEffect(() => {
  if (!lints.value && activeTab.value === 'lint') activeTab.value = 'design'
  if (!animates.value && activeTab.value === 'animate') activeTab.value = 'design'
  if (!prototypes.value && activeTab.value === 'prototype') activeTab.value = 'design'
  if (!moves.value && activeTab.value === 'motion') activeTab.value = 'design'
})

/**
 * The simple editor has no tabs, but a deck keeps the two it needs. A panel opened by a shortcut or
 * the search is headed by its name and the way back.
 */
const simple = useSimpleMode()
const tabbed = computed(() => !simple.value || animates.value)
const barTitleId = useId()
const backTitleId = useId()
const ownTab = computed(
  () => activeTab.value === 'design' || (animates.value && activeTab.value === 'animate')
)
const tabLabel = computed(
  () =>
    ({
      design: panels.value.design,
      prototype: prototypeMessages.value.prototype,
      motion: motionMessages.value.motion,
      animate: slideMessages.value.animate,
      code: panels.value.code,
      ai: panels.value.ai,
      lint: checkMessages.value.tab
    })[activeTab.value]
)
/** Without tabs a panel is named by the title above it. */
const panelNaming = computed(() =>
  tabbed.value && (ownTab.value || !simple.value)
    ? {}
    : { role: 'region', 'aria-labelledby': ownTab.value ? barTitleId : backTitleId }
)

/** Errors and warnings on the current page; suggestions do not earn an indicator. */
const problemCount = computed(() => {
  const snapshot = store.designCheck.snapshot.value
  if (!snapshot || snapshot.pageId !== store.state.currentPageId) return null
  const counts = countIssues(snapshot.issues)
  return { total: counts.error + counts.warning, severity: counts.error > 0 ? 'error' : 'warning' }
})
</script>

<template>
  <aside
    data-test-id="properties-panel"
    class="flex min-w-0 flex-1 flex-col overflow-hidden border-s border-border bg-panel"
    style="contain: paint layout style"
  >
    <SimpleBar v-if="simple && !history" :title-id="barTitleId">
      <template v-if="!tabbed && activeTab === 'design'" #default>
        <ZoomDropdown />
      </template>
    </SimpleBar>
    <VersionHistoryPanel v-if="history" />
    <CommentsPanel v-else-if="commenting" />
    <InspectPanel v-else-if="inspecting" />
    <TabsRoot
      v-show="!commenting && !history && !inspecting"
      v-model="activeTab"
      class="flex min-h-0 flex-1 flex-col"
    >
      <TabsList v-if="tabbed" :class="tabStyles.list()">
        <TabsTrigger
          value="design"
          data-test-id="properties-tab-design"
          :class="tabStyles.trigger()"
        >
          {{ panels.design }}
        </TabsTrigger>
        <TabsTrigger
          v-if="prototypes && !simple"
          value="prototype"
          data-test-id="properties-tab-prototype"
          :class="tabStyles.trigger()"
        >
          <icon-lucide-workflow :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ prototypeMessages.prototype }}</span>
        </TabsTrigger>
        <TabsTrigger
          v-if="moves && !simple"
          value="motion"
          data-test-id="properties-tab-motion"
          :class="tabStyles.trigger()"
        >
          <icon-lucide-diamond :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ motionMessages.motion }}</span>
        </TabsTrigger>
        <TabsTrigger
          v-if="animates"
          value="animate"
          data-test-id="properties-tab-animate"
          :class="tabStyles.trigger()"
        >
          <icon-lucide-wand-sparkles :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ slideMessages.animate }}</span>
        </TabsTrigger>
        <TabsTrigger
          v-if="!simple"
          value="code"
          data-test-id="properties-tab-code"
          :class="tabStyles.trigger()"
        >
          <icon-lucide-code :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ panels.code }}</span>
        </TabsTrigger>
        <TabsTrigger
          v-if="!simple"
          value="ai"
          data-test-id="properties-tab-ai"
          :class="tabStyles.trigger()"
        >
          <icon-lucide-sparkles :class="tabStyles.icon()" aria-hidden="true" />
          <span :class="tabStyles.label()">{{ panels.ai }}</span>
        </TabsTrigger>
        <TabsTrigger
          v-if="lints && !simple"
          value="lint"
          data-test-id="properties-tab-lint"
          :aria-label="
            problemCount?.total
              ? `${checkMessages.tab}, ${checkMessages.tabCount({ count: problemCount.total })}`
              : checkMessages.tab
          "
          :class="tabStyles.trigger()"
        >
          <!-- Errors and warnings tint the icon, which costs no room in a full row. -->
          <icon-lucide-list-checks
            :data-severity="problemCount?.total ? problemCount.severity : undefined"
            :class="tabStyles.icon()"
            aria-hidden="true"
          />
          <span :class="tabStyles.label()">{{ checkMessages.tab }}</span>
        </TabsTrigger>
        <ZoomDropdown v-if="activeTab === 'design'" />
      </TabsList>
      <SimpleBackBar
        v-if="simple && !ownTab"
        :title-id="backTitleId"
        :label="tabLabel"
        @back="activeTab = 'design'"
      />

      <TabsContent
        value="design"
        class="flex min-h-0 flex-1 flex-col"
        data-document-fields
        :force-mount="true"
        v-bind="panelNaming"
        :hidden="activeTab !== 'design'"
      >
        <template v-if="viewing">
          <p :class="tabStyles.notice()" data-test-id="view-only-note">
            <icon-lucide-eye :class="tabStyles.icon()" aria-hidden="true" />
            {{ hosting.viewOnlyHint({ host: hostName }) }}
          </p>
          <InspectPanel embedded />
        </template>
        <DesignPanel v-else />
      </TabsContent>

      <TabsContent
        value="prototype"
        class="flex min-h-0 flex-1 flex-col"
        data-document-fields
        v-bind="panelNaming"
        :hidden="activeTab !== 'prototype'"
      >
        <PrototypePanel v-if="activeTab === 'prototype'" />
      </TabsContent>

      <TabsContent
        value="motion"
        class="flex min-h-0 flex-1 flex-col"
        data-document-fields
        v-bind="panelNaming"
        :hidden="activeTab !== 'motion'"
      >
        <MotionPanel v-if="activeTab === 'motion'" />
      </TabsContent>

      <TabsContent
        v-if="animates"
        value="animate"
        class="flex min-h-0 flex-1 flex-col"
        data-document-fields
        v-bind="panelNaming"
        :hidden="activeTab !== 'animate'"
      >
        <AnimatePanel v-if="activeTab === 'animate'" />
      </TabsContent>

      <TabsContent
        value="code"
        class="flex min-h-0 flex-1 flex-col"
        :force-mount="true"
        v-bind="panelNaming"
        :hidden="activeTab !== 'code'"
      >
        <CodePanel :active="activeTab === 'code'" />
      </TabsContent>

      <TabsContent
        value="lint"
        class="flex min-h-0 flex-1 flex-col"
        :force-mount="true"
        v-bind="panelNaming"
        :hidden="activeTab !== 'lint'"
      >
        <DesignCheckPanel :active="activeTab === 'lint'" />
      </TabsContent>

      <TabsContent
        value="ai"
        class="flex min-h-0 flex-1 flex-col"
        :force-mount="true"
        v-bind="panelNaming"
        :hidden="activeTab !== 'ai'"
      >
        <ChatPanel />
      </TabsContent>
    </TabsRoot>
  </aside>
</template>
