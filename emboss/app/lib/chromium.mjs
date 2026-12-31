// A browser built on Chromium (Emboss's own window, Chrome, Brave, Vivaldi, Opera and others) with a
// profile of Emboss's own, told to keep to itself. Everything here is for that profile alone, on the command
// line and in its files; the person's own browser and Windows stay as they are.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ORIGIN } from './config.mjs'
import { proxyScriptAddress } from './private-hosts.mjs'

/** Parts that no switch and no setting turns off. The names are the browsers' own. */
const FEATURES_OFF = [
  // Looking for other devices in the network.
  'MediaRouter',
  'DialMediaRouteProvider',
  // Fetching models and hints about pages.
  'OptimizationHints',
  'OptimizationGuideModelDownloading',
  // Chrome asking Google whether its search may show AI answers, and what time it is.
  'AimServerEligibilityEnabled',
  'AimServerRequestOnStartupEnabled',
  'AimServerRequestOnIdentityChangeEnabled',
  'NetworkTimeServiceQuerying'
]
/** Chrome asks Google who is signed in at each start; so it does not while nobody is. */
const FEATURES_ON = ['SkipListAccountsWithoutGaiaCookies']
/**
 * Where Chrome finds Google's search, which it asks for its AI answers (`async/folae`) at each start
 * whatever the features above say: a port of this PC that nothing answers on and browsers refuse.
 * Pages, sign-in at an AI provider among them, use their own addresses and are not touched.
 */
const NO_SEARCH = 'https://127.0.0.1:9/'

/** What the browser is told each time, with a window or without one. */
export function sharedArguments(profile) {
  return [
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-crash-restore-bubble',
    '--disable-search-engine-choice-screen',
    '--allow-browser-signin=false',
    '--disable-background-mode',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-domain-reliability',
    '--no-pings',
    `--disable-features=${FEATURES_OFF.join(',')}`,
    `--enable-features=${FEATURES_ON.join(',')}`,
    `--google-base-url=${NO_SEARCH}`,
    `--proxy-pac-url=${proxyScriptAddress()}`,
    // Claude keeps working in the window while another one covers it.
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows'
  ]
}

/** The settings a new profile starts with; the browser adds its own to them. */
const PREFERENCES = {
  signin: { allowed: false, allowed_on_next_startup: false },
  alternate_error_pages: { enabled: false },
  net: { network_prediction_options: 2 },
  search: { suggest_enabled: false },
  translate: { enabled: false },
  // Brave changes some of the pixels a page reads back, which would end up in exported pictures.
  profile: { content_settings: { exceptions: { braveShields: { '127.0.0.1,*': { setting: 2 } } } } }
}
const LOCAL_STATE = {
  background_mode: { enabled: false },
  user_experience_metrics: { reporting_enabled: false },
  brave: { p3a: { enabled: false, notice_acknowledged: true }, stats: { reporting_enabled: false } }
}

export function readPreferences(profile) {
  try {
    return JSON.parse(readFileSync(join(profile, 'Default', 'Preferences'), 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`The browser's settings could not be read: ${error.message}`)
    return {}
  }
}

/**
 * What the person decided about their installed fonts, which Chromium asks once in a browser's window.
 * Asked without one it would say no and remember that, so an open question is answered for each run
 * alone; a no from the person stays a no.
 */
export function fontsRefused(profile) {
  const sites = readPreferences(profile).profile?.content_settings?.exceptions?.local_fonts ?? {}
  return Object.entries(sites).some(([site, { setting }]) => site.startsWith(`${ORIGIN},`) && setting === 2)
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
function merged(one, other) {
  const all = { ...one }
  for (const [key, value] of Object.entries(other)) {
    all[key] = isObject(value) && isObject(all[key]) ? merged(all[key], value) : value
  }
  return all
}

export const chromium = {
  /** The browser holds this file for as long as it uses the profile. */
  lock: 'lockfile',
  /** In each of the databases with the person's data, the file that it holds for as long as it is open. */
  databases(profile) {
    const indexed = join(profile, 'Default', 'IndexedDB')
    const names = existsSync(indexed) ? readdirSync(indexed).filter((name) => name.endsWith('.leveldb')) : []
    return [join(profile, 'Default', 'Local Storage', 'leveldb'), ...names.map((name) => join(indexed, name))]
      .map((folder) => join(folder, 'LOCK'))
  },
  /** The pages it had open, which it would open again after a crash. */
  pages: [join('Default', 'Sessions')],
  windowArguments: (url, profile, isFirst) => [
    `--app=${url}`,
    ...sharedArguments(profile),
    ...(isFirst ? ['--window-size=1500,950'] : [])
  ],
  /** Steered through two pipes that only the server holds; it ends when they close. */
  hiddenArguments: (profile) => [
    '--headless=new',
    '--remote-debugging-pipe',
    '--mute-audio',
    '--window-size=1500,950',
    ...sharedArguments(profile),
    'about:blank'
  ],
  /** Writes the settings of a profile that has none yet; `more` are those kept from another one. */
  prepare(profile, { more = {} } = {}) {
    const file = join(profile, 'Default', 'Preferences')
    if (existsSync(file)) return
    mkdirSync(join(profile, 'Default'), { recursive: true })
    writeFileSync(file, JSON.stringify(merged(PREFERENCES, more)))
    writeFileSync(join(profile, 'Local State'), JSON.stringify(LOCAL_STATE))
  }
}
