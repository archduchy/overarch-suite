import { expect, test } from 'bun:test'

import { robloxMessageDefaults as messages } from '#vue/i18n/messages/roblox'

test('names every choice that changes the pictures where pasted lines fit none', () => {
  for (const choice of [messages.text, 'background', messages.pictureSize])
    expect(messages.unmatchedHint).toContain(choice.toLowerCase())
})
