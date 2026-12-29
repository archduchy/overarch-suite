// How the app's window is told to keep to itself:  node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

import { chromium } from '../lib/chromium.mjs'
import { firefox } from '../lib/firefox.mjs'
import { trialArguments } from '../lib/window.mjs'

const args = chromium.windowArguments('http://127.0.0.1:1490/', 'D:\\data\\edge-profile', false)
const valueOf = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)

/** Whether the window's proxy script sends `host` nowhere; `shExpMatch` is the browser's. */
function isBlocked(host) {
  const [, script] = valueOf('proxy-pac-url').split(';base64,')
  const shExpMatch = (text, pattern) =>
    new RegExp(`^${pattern.replaceAll('.', '\\.').replaceAll('*', '.*')}$`).test(text)
  const answer = runInNewContext(
    `${Buffer.from(script, 'base64')}\nFindProxyForURL('https://' + host + '/', host)`,
    { shExpMatch, host }
  )
  assert.match(answer, /^(DIRECT|PROXY 127\.0\.0\.1:9)$/)
  return answer !== 'DIRECT'
}

test('the window uses its own profile and signs nobody in', () => {
  assert.equal(valueOf('user-data-dir'), 'D:\\data\\edge-profile')
  assert.equal(valueOf('allow-browser-signin'), 'false')
  assert.ok(args.includes('--disable-sync'))
})

test('Chrome asks Google neither who is signed in nor for its AI answers', () => {
  assert.ok(valueOf('enable-features').split(',').includes('SkipListAccountsWithoutGaiaCookies'))
  assert.equal(new URL(valueOf('google-base-url')).host, '127.0.0.1:9')
})

test('a window that crashed is not opened again, nor offered', () => {
  assert.ok(args.includes('--hide-crash-restore-bubble'))
})

test('the browser makers\' services are out of reach, and what the person turns on is not', () => {
  const blocked = [
    'edge.microsoft.com', 'www.bing.com', 'substrate.office.com', 'mss.office.com',
    'prod.rewardsplatform.microsoft.com', 'edge-consumer-static.azureedge.net',
    'exo.nel.measure.office.net', 'self.events.data.microsoft.com', 'config.edge.skype.com',
    'ntp.msn.com', 'copilot.microsoft.com',
    'update.googleapis.com', 'clients2.google.com', 'optimizationguide-pa.googleapis.com', 'mtalk.google.com',
    'redirector.gvt1.com', 'p3a.brave.com', 'incoming.telemetry.mozilla.org', 'firefox.settings.services.mozilla.com'
  ]
  for (const host of blocked) assert.ok(isBlocked(host), host)
  const open = [
    'api.anthropic.com', 'api.openai.com', 'auth.openai.com', 'openrouter.ai', 'my.openai.azure.com',
    'my.services.ai.azure.com', 'fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net',
    'api.unsplash.com', 'login.live.com', 'login.microsoftonline.com', 'login.microsoft.com',
    'nav.smartscreen.microsoft.com', 'mysite.azureedge.net', '127.0.0.1',
    'accounts.google.com', 'generativelanguage.googleapis.com', 'safebrowsing.googleapis.com'
  ]
  for (const host of open) assert.ok(!isBlocked(host), host)
})

test('what hosting a board needs is let through, and nothing in WebRTC is switched', () => {
  for (const host of ['broker.hivemq.com', 'broker.emqx.io', 'stun.l.google.com', 'stun.cloudflare.com']) {
    assert.ok(!isBlocked(host), host)
  }
  assert.doesNotMatch(args.join(' '), /webrtc|mdns/i)
  const server = readFileSync(new URL('../lib/server.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(server, /connect-src|default-src|webrtc/)
})

test('nothing that keeps the window safe is turned off, and nothing that shows a warning bar is used', () => {
  const line = args.join(' ')
  assert.doesNotMatch(line, /sandbox|certificate|web-security|isolation|IsolateOrigins|phishing|smartscreen/i)
  assert.doesNotMatch(line, /--host-(resolver-)?rules|--test-type/)
})

const [inChrome, inFirefox] = [{ engine: 'chromium' }, { engine: 'firefox' }]
const HEADLESS = '["--headless=new","--remote-debugging-port=9222"]'

test('trial arguments under the old name still count, and the new name goes first', () => {
  assert.deepEqual(trialArguments(inChrome, {}), [])
  assert.deepEqual(trialArguments(inChrome, { EMBOSS_EDGE_ARGS: HEADLESS }), JSON.parse(HEADLESS))
  assert.deepEqual(trialArguments(inChrome, { EMBOSS_WINDOW_ARGS: '["--new"]', EMBOSS_EDGE_ARGS: HEADLESS }), ['--new'])
  assert.deepEqual(trialArguments(inFirefox, { EMBOSS_WINDOW_ARGS: '[]', EMBOSS_EDGE_ARGS: HEADLESS }), [])
})

test('Firefox shows no window either when a trial asks for none in Chromium\'s words', () => {
  assert.deepEqual(trialArguments(inFirefox, { EMBOSS_EDGE_ARGS: HEADLESS }), ['-headless'])
  assert.deepEqual(trialArguments(inFirefox, { EMBOSS_WINDOW_ARGS: HEADLESS }), ['-headless'])
  assert.deepEqual(trialArguments(inFirefox, { EMBOSS_EDGE_ARGS: '["--other"]' }), ['--other'])
})
