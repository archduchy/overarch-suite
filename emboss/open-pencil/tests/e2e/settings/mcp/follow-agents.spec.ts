import { expect, test } from '#tests/e2e/fixtures'
import { CanvasHelper } from '#tests/helpers/canvas'

test('Follow agents in the MCP settings and in the chat header are one switch', async ({
  page
}) => {
  await page.goto('/?test')
  await new CanvasHelper(page).waitForInit()
  await page.getByTestId('app-settings-trigger').click()
  await page.getByTestId('settings-section-mcp').click()

  const follow = page.getByTestId('settings-mcp-follow-agents')
  await expect(follow).toBeChecked()
  await follow.click()
  await expect(follow).not.toBeChecked()
  await page.keyboard.press('Escape')

  await page.getByTestId('properties-tab-ai').click()
  const header = page.getByTestId('chat-follow-agents')
  await expect(header).not.toHaveAttribute('aria-pressed', 'true')
  await header.click()
  await expect(header).toHaveAttribute('aria-pressed', 'true')

  await page.getByTestId('app-settings-trigger').click()
  await page.getByTestId('settings-section-mcp').click()
  await expect(follow).toBeChecked()
})
