import { expect, test } from 'bun:test'

import { repoPath } from '@open-pencil/test-support/paths'

/** What `recentFilesAvailable` answers in a build made with these globals set. */
function availableIn(...defines: string[]): string {
  const script = `import { recentFilesAvailable } from '@/app/recent-files/preferences'
console.log(recentFilesAvailable())`
  const { stdout } = Bun.spawnSync(
    [process.execPath, ...defines.flatMap((define) => ['--define', define]), '-e', script],
    { cwd: repoPath('.'), windowsHide: true }
  )
  return stdout.toString().trim()
}

// Two starts of Bun take a while on a busy computer.
test('the local app lists the files a person opens, a browser tab does not', () => {
  expect(availableIn('__OPENPENCIL_LOCAL_APP__=true')).toBe('true')
  expect(availableIn()).toBe('false')
}, 60_000)
