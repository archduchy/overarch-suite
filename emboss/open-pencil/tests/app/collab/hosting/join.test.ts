import { afterEach, describe, expect, test } from 'bun:test'

import { formatInviteLink, type BoardInvite, type GuestEnd } from '@open-pencil/collab/hosting'
import {
  createMemoryIntroducer,
  createMemoryPeerLinks
} from '@open-pencil/test-support/collab/memory-transport'

import {
  aiSetupUnderway,
  closeAISetup,
  openAISetup
} from '@/app/ai/models/settings/onboarding/dialog'
import { offerClickedLink } from '@/app/collab/hosting/clicked-link'
import { joinedBoards, leaveBoard } from '@/app/collab/hosting/guest'
import {
  canTryAgain,
  closeJoinDialog,
  joinBoard,
  joinStep,
  openJoinDialog,
  proposeClickedLink,
  submitJoinText
} from '@/app/collab/hosting/join'
import { aiSetupShown, joinDialogShown } from '@/app/collab/hosting/question'
import { appPreferences, updateAISetupState } from '@/app/settings/preferences/store'
import { closeTab, getActiveStore, getTabsSnapshot } from '@/app/tabs'

import { ANA, scriptedGuest, type ScriptedGuest } from '#tests/helpers/collab/scripted-guest'

const invite: BoardInvite = {
  room: new Uint8Array(16).fill(1),
  secret: new Uint8Array(32).fill(2),
  hostKeyHash: new Uint8Array(32).fill(3)
}
const link = formatInviteLink(invite)

const service = createMemoryIntroducer()
const network = createMemoryPeerLinks()
const services = () => ({ introducer: service.connect(), links: network.device() })

/** Joins what the dialog asks about, with visits the test plays; gives each visit made. */
function joinScripted(): ScriptedGuest[] {
  const visits: ScriptedGuest[] = []
  joinBoard(services, () => {
    const visit = scriptedGuest()
    visits.push(visit)
    return visit
  })
  return visits
}

afterEach(async () => {
  for (const { store } of joinedBoards()) leaveBoard(store)
  for (const tab of getTabsSnapshot()) await closeTab(tab.id, 'discard')
  closeJoinDialog()
})

describe('joining a board', () => {
  test('a link among other words is found, and only asks', () => {
    openJoinDialog()
    submitJoinText(`Join me here: <${link}>, thanks`)
    expect(joinStep.value).toMatchObject({ step: 'confirm', invite })
    expect(service.published).toHaveLength(0)
    expect(joinedBoards()).toHaveLength(0)
  })

  test.each([
    ['nothing here', 'none'],
    [link.slice(0, -5), 'damaged'],
    [link.replace('/join/1/', '/join/2/'), 'newer']
  ])('a text without a usable link says what is wrong: %#', (text, problem) => {
    openJoinDialog()
    submitJoinText(text)
    expect(joinStep.value).toMatchObject({ step: 'paste', problem })
  })

  test('a clicked link proposes joining and does nothing else', async () => {
    Object.assign(globalThis, { document: { visibilityState: 'visible' } })
    try {
      await offerClickedLink(async () => link)
    } finally {
      Reflect.deleteProperty(globalThis, 'document')
    }
    expect(joinStep.value).toMatchObject({ step: 'confirm' })
    expect(service.published).toHaveLength(0)
  })

  test('a clicked link asks before the welcome, and after a setup under way', () => {
    const shown = () => ({ join: joinDialogShown.value, setup: aiSetupShown.value })
    openAISetup('welcome')
    expect(shown()).toEqual({ join: false, setup: true })
    proposeClickedLink(link)
    expect(shown()).toEqual({ join: true, setup: false })
    closeJoinDialog()
    expect(shown()).toEqual({ join: false, setup: true })

    aiSetupUnderway.value = true
    proposeClickedLink(link)
    expect(shown()).toEqual({ join: false, setup: true })
    aiSetupUnderway.value = false
    closeAISetup()
    expect(shown()).toEqual({ join: true, setup: false })
  })

  test('the welcome stays away from a board joined before it was answered', () => {
    updateAISetupState('pending')
    openAISetup('welcome')
    proposeClickedLink(link)
    const [visit] = joinScripted()
    visit.say({ phase: 'at-the-door' })
    expect(aiSetupShown.value).toBe(false)
    visit.say({ phase: 'on-board', me: ANA, connection: 'live' })
    expect(aiSetupShown.value).toBe(false)
    for (const { store } of joinedBoards()) leaveBoard(store)
    expect(aiSetupShown.value).toBe(false)
    // The next start offers it, and asking for the setup still opens it now.
    expect(appPreferences.value.onboarding.aiSetup).toBe('pending')
    openAISetup()
    expect(aiSetupShown.value).toBe(true)
    closeAISetup()
  })

  test('confirming follows the visit until the board opens in a tab of its own', () => {
    submitJoinText(link)
    const [visit] = joinScripted()
    for (const phase of ['unreachable', 'waiting-for-host', 'connecting', 'at-the-door'] as const) {
      visit.say({ phase })
      expect(joinStep.value).toMatchObject({ step: 'joining', state: { phase } })
    }
    visit.say({ phase: 'on-board', me: ANA, connection: 'live' })
    expect(joinStep.value).toBeNull()
    expect(joinedBoards().map(({ me }) => me.value.hostName)).toEqual(['Dana'])
    expect(joinedBoards().map(({ store }) => store)).toEqual([getActiveStore()])
  })

  test('closing the dialog gives the visit up', () => {
    submitJoinText(link)
    const [visit] = joinScripted()
    closeJoinDialog()
    expect(visit.left()).toBe(true)
    // What a visit given up still says opens nothing.
    visit.say({ phase: 'on-board', me: ANA, connection: 'live' })
    expect(joinedBoards()).toHaveLength(0)
    expect(joinStep.value).toBeNull()
  })

  test('trying again is a new visit', () => {
    submitJoinText(link)
    const [first] = joinScripted()
    first.say({ phase: 'over', reason: 'declined', me: null })
    const [second] = joinScripted()
    expect(second).not.toBe(first)
    first.say({ phase: 'at-the-door' })
    expect(joinStep.value).toMatchObject({ step: 'joining', state: { phase: 'reaching' } })
  })

  test('the link of a board that is open brings it forward instead of asking', () => {
    submitJoinText(link)
    joinScripted()[0].say({ phase: 'on-board', me: ANA, connection: 'live' })
    proposeClickedLink(link)
    expect(joinStep.value).toBeNull()
  })

  test('a clicked link changes nothing while another is being decided', () => {
    const elsewhere = new Uint8Array(16).fill(9)
    const other = formatInviteLink({ ...invite, room: elsewhere })
    submitJoinText(link)
    for (const clicked of [other, link.slice(0, -5)]) {
      proposeClickedLink(clicked)
      expect(joinStep.value).toMatchObject({ step: 'confirm', invite })
    }
    const [visit] = joinScripted()
    visit.say({ phase: 'at-the-door' })
    for (const clicked of [other, link.slice(0, -5)]) {
      proposeClickedLink(clicked)
      expect(visit.left()).toBe(false)
      expect(joinStep.value).toMatchObject({ step: 'joining', state: { phase: 'at-the-door' } })
    }
    // Once that one is over, the next may be asked about.
    visit.say({ phase: 'over', reason: 'declined', me: null })
    proposeClickedLink(other)
    expect(joinStep.value).toMatchObject({ step: 'confirm', invite: { room: elsewhere } })
  })

  test('another try is offered only where it can go better', () => {
    const offered = (['removed', 'replaced', 'limits', 'left'] satisfies GuestEnd[]).filter(
      canTryAgain
    )
    expect(offered).toEqual([])
    expect(canTryAgain('no-connection')).toBe(true)
    // Its host can make the board smaller.
    expect(canTryAgain('too-large')).toBe(true)
  })
})
