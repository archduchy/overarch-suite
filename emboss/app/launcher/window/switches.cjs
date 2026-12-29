// What the browser part is told. The server gives most of it on the command line; this adds what the
// window needs and what keeps it from calling anywhere, should the server not have said so.
'use strict'

const ALWAYS = [
  'disable-background-networking', 'disable-component-update', 'disable-domain-reliability', 'disable-sync',
  'no-pings', 'no-first-run', 'disable-renderer-backgrounding', 'disable-backgrounding-occluded-windows'
]
/** The first keeps a window drawing that others cover. */
const FEATURES_OFF = ['CalculateNativeWinOcclusion', 'MediaRouter', 'DialMediaRouteProvider', 'OptimizationHints', 'NetworkTimeServiceQuerying']

function setSwitches(commandLine, { isHidden }) {
  for (const name of ALWAYS) if (!commandLine.hasSwitch(name)) commandLine.appendSwitch(name)
  const off = commandLine.getSwitchValue('disable-features').split(',').filter(Boolean)
  commandLine.appendSwitch('disable-features', [...new Set([...off, ...FEATURES_OFF])].join(','))
  if (!isHidden) return
  // As sharp as the browser without a window made it, whatever screen there is.
  commandLine.appendSwitch('force-device-scale-factor', '1')
  commandLine.appendSwitch('mute-audio')
}

module.exports = { setSwitches }
