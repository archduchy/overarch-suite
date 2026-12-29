// Firefox and its relatives with a profile of Emboss's own, which it shows Emboss in as a normal
// page. Firefox reads `user.js` in that profile at each start; the person's own profile, and what
// is set for Firefox as a whole, stay as they are.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { proxyScriptAddress } from './private-hosts.mjs'

const SETTINGS = {
  // No welcome, no questions, no pages of its own beside Emboss.
  'browser.aboutwelcome.enabled': false,
  'browser.startup.page': 0,
  'browser.startup.homepage': 'about:blank',
  'browser.startup.homepage_override.mstone': 'ignore',
  'browser.newtabpage.enabled': false,
  'browser.newtabpage.activity-stream.feeds.topsites': false,
  'browser.newtabpage.activity-stream.feeds.section.topstories': false,
  'browser.newtabpage.activity-stream.showSponsored': false,
  'browser.newtabpage.activity-stream.showSponsoredTopSites': false,
  'browser.newtabpage.activity-stream.asrouter.userprefs.cfr.addons': false,
  'browser.newtabpage.activity-stream.asrouter.userprefs.cfr.features': false,
  'browser.shell.checkDefaultBrowser': false,
  'browser.sessionstore.resume_from_crash': false,
  // After some starts that crashed it would ask whether to start in Troubleshoot Mode, see below.
  'toolkit.startup.max_resumed_crashes': -1,
  'browser.toolbars.bookmarks.visibility': 'never',
  'browser.translations.automaticallyPopup': false,
  'browser.tabs.warnOnClose': false,
  'browser.uitour.enabled': false,
  'termsofuse.bypassNotification': true,
  // No account, no sync, no reports, no trials, no background traffic.
  'identity.fxaccounts.enabled': false,
  'datareporting.healthreport.uploadEnabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'datareporting.usage.uploadEnabled': false,
  'toolkit.telemetry.enabled': false,
  'toolkit.telemetry.unified': false,
  'toolkit.telemetry.server': 'data:,',
  'toolkit.telemetry.archive.enabled': false,
  'browser.crashReports.unsubmittedCheck.enabled': false,
  'app.normandy.enabled': false,
  'app.shield.optoutstudies.enabled': false,
  'browser.discovery.enabled': false,
  'browser.region.network.url': '',
  'browser.region.update.enabled': false,
  'browser.search.update': false,
  'browser.search.suggest.enabled': false,
  'browser.urlbar.suggest.quicksuggest.sponsored': false,
  'dom.push.connection.enabled': false,
  'extensions.update.enabled': false,
  'extensions.getAddons.cache.enabled': false,
  'network.captive-portal-service.enabled': false,
  'network.connectivity-service.enabled': false,
  'network.dns.disablePrefetch': true,
  'network.prefetch-next': false,
  'network.http.speculative-parallel-limit': 0,
  'network.proxy.type': 2,
  // Emboss keeps settings and unsaved work in this profile, so nothing is cleared or left out.
  'browser.privatebrowsing.autostart': false,
  'privacy.sanitize.sanitizeOnShutdown': false,
  'network.cookie.lifetimePolicy': 0,
  'dom.storage.enabled': true,
  // These change the pixels a page reads back, which would end up in exported pictures.
  'privacy.resistFingerprinting': false,
  'privacy.fingerprintingProtection': false,
  'privacy.baselineFingerprintingProtection': false,
  'webgl.disabled': false,
  // Claude keeps working in the window while another one covers it.
  'widget.windows.window_occlusion_tracking.enabled': false,
  // The page without a window closes itself, which ends Firefox the clean way (`farewell.mjs`).
  'dom.allow_scripts_to_close_windows': true
}

const userScript = (hidden) =>
  Object.entries({
    ...SETTINGS,
    // Without a window nobody can answer whether to leave a page.
    'dom.disable_beforeunload': hidden,
    'network.proxy.autoconfig_url': proxyScriptAddress()
  })
    .map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`)
    .join('')

export const firefox = {
  /**
   * What it gets beside this process's own environment. It looks at the keyboard as it starts, and
   * with Shift down it asks whether to start in Troubleshoot Mode, before it opens any page. That
   * is a person typing in another program while Emboss starts Firefox without a window, where the
   * question can be neither seen nor answered.
   */
  environment: { MOZ_DISABLE_SAFE_MODE_KEY: '1' },
  lock: 'parent.lock',
  pages: ['sessionstore.jsonlz4', 'sessionstore-backups'],
  windowArguments: (url, profile, isFirst) => [
    '-profile',
    profile,
    ...(isFirst ? ['-width', '1500', '-height', '950'] : []),
    url
  ],
  hiddenArguments: (profile, url) => ['-headless', '-no-remote', '-profile', profile, '-width', '1500', '-height', '950', url],
  /** At each start, so that a newer Emboss's settings count in an older profile too. */
  prepare(profile, { hidden }) {
    mkdirSync(profile, { recursive: true })
    writeFileSync(join(profile, 'user.js'), userScript(hidden))
  }
}
