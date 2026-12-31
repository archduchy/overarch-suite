import { expect, test } from 'bun:test'

import { repoPath } from '@open-pencil/test-support/paths'

/** What `recentFilesAvailable` answers in a build made with these globals set. */
async function availableIn(...defines: string[]): Promise<string> {
  const script = `import { recentFilesAvailable } from '@/app/recent-files/preferences'
console.log(recentFilesAvailable())`
  const build = Bun.spawn(
    [process.execPath, ...defines.flatMap((define) => ['--define', define]), '-e', script],
    { cwd: repoPath('.'), windowsHide: true, stdout: 'pipe', stderr: 'pipe' }
  )
  const [exitCode, stdout, stderr] = await Promise.all([
    build.exited,
    new Response(build.stdout).text(),
    new Response(build.stderr).text()
  ])
  if (exitCode !== 0) throw new Error(stderr)
  return stdout.trim()
}

// Each start loads the app's settings and what they need: 6 to 9 seconds for both.
test('the local app lists the files a person opens, a browser tab does not', async () => {
  const answers = await Promise.all([availableIn('__OPENPENCIL_LOCAL_APP__=true'), availableIn()])
  expect(answers).toEqual(['true', 'false'])
}, 25_000)
