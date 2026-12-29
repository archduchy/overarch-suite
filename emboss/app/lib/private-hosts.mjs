// Where browsers get their extras from and report to. Emboss's own profile sends requests for these
// hosts nowhere; they are the browser makers' services, never ones Emboss or a sign-in asks.

const MICROSOFT = [
  '*.microsoft.com', '*.bing.com', '*.bing.net', '*.msn.com', '*.office.com', '*.office.net',
  '*.office365.com', '*.skype.com', '*.microsoftapp.net', 'edge*.azureedge.net', 'msedge*.azureedge.net'
]
const GOOGLE = [
  'update.googleapis.com', 'clientservices.googleapis.com', 'optimizationguide-pa.googleapis.com',
  'content-autofill.googleapis.com', 'chromewebstore.googleapis.com', 'chromesyncpasswords-pa.googleapis.com',
  'passwordsleakcheck-pa.googleapis.com', 'privacysandbox*.googleapis.com', 'clients*.google.com',
  'android.clients.google.com', 'chromewebstore.google.com', 'chrome.google.com', 'mtalk.google.com', '*.gvt1.com', '*.gvt2.com'
]
const OTHERS = [
  '*.brave.com', '*.bravesoftware.com', '*.brave.software', '*.vivaldi.com', '*.opera.com',
  '*.operacdn.com', '*.opera-api.com', '*.opera-api2.com'
]
const MOZILLA = [
  '*.mozilla.org', '*.mozilla.com', '*.mozilla.net', '*.mozgcp.net', '*.firefox.com',
  '*.librewolf.net', '*.waterfox.net', '*.waterfox.com', '*.floorp.app', '*.zen-browser.app'
]

/** Left open: what guards the pages a sign-in opens, and a Microsoft account someone picks there. */
const HOSTS_ON = [
  '*.smartscreen.microsoft.com', 'login.microsoft.com', 'crl*.microsoft.com', '*ocsp.microsoft.com'
]

/**
 * Sends requests for those hosts to a port nothing answers on, and leaves all others alone. It is
 * a proxy script because Chromium shows a warning bar for the switches that refuse names. The
 * browser follows it instead of the proxy Windows is set to, and does not search the network for one.
 * What hosting a board needs is among the others (`test/window.test.mjs` names it): two brokers over
 * WebSocket, and STUN and the friends' PCs over UDP, which no proxy script applies to.
 */
export function proxyScript() {
  return `function FindProxyForURL(url, host) {
  function isOneOf(patterns) {
    return patterns.some(function (pattern) { return shExpMatch(host.toLowerCase(), pattern) })
  }
  var off = isOneOf(${JSON.stringify([...MICROSOFT, ...GOOGLE, ...OTHERS, ...MOZILLA])}) && !isOneOf(${JSON.stringify(HOSTS_ON)})
  return off ? 'PROXY 127.0.0.1:9' : 'DIRECT'
}`
}

export const proxyScriptAddress = () =>
  `data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(proxyScript()).toString('base64')}`
