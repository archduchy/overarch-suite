import { describe, expect, test } from 'bun:test'

import { isAISetupSkipped } from '@/app/ai/models/settings/onboarding/skipped'

describe('guided AI setup turned off by the installation', () => {
  test('only the launcher’s own cookie turns it off', () => {
    expect(isAISetupSkipped('emboss_ai_setup=off')).toBe(true)
    expect(isAISetupSkipped('other=1; emboss_ai_setup=off; last=2')).toBe(true)
    expect(isAISetupSkipped('')).toBe(false)
    expect(isAISetupSkipped('emboss_ai_setup=on')).toBe(false)
    expect(isAISetupSkipped('not_emboss_ai_setup=off')).toBe(false)
  })
})
