import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  assertReachable,
  checkFolder,
  folderRefusal,
  isWithin,
  sessionFolders,
  type SystemPlaces
} from '#mcp/folders'
import { resolveSafePath } from '#mcp/tool/output'

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  // Newest first, so each link goes by itself before the folder that holds it.
  for (const cleanup of cleanups.splice(0).toReversed()) await cleanup()
})

/** An empty folder of the test's own. */
async function folder(): Promise<string> {
  const path = await realpath(await mkdtemp(join(tmpdir(), 'op-folders-')))
  cleanups.push(() => rm(path, { recursive: true }))
  return path
}

/** A link to another of the test's folders. */
async function link(target: string, path: string): Promise<string> {
  await symlink(target, path, 'junction')
  cleanups.push(() => unlink(path))
  return path
}

/** A system whose home is a folder of the test's own, so the temporary folders count as ordinary. */
async function places(): Promise<Required<SystemPlaces>> {
  return { env: {}, home: await folder() }
}

describe('which folders file tools can be given', () => {
  test('never a drive, the home folder, or what holds settings and programs', () => {
    const home = resolve('/people/me')
    const env = {
      APPDATA: join(home, 'AppData/Roaming'),
      SystemRoot: resolve('/Windows'),
      ProgramFiles: resolve('/Program Files'),
      'ProgramFiles(x86)': resolve('/Program Files (x86)')
    }
    const refused = (path: string) => folderRefusal(resolve(path), { env, home })
    expect(refused('/')).toBe('it is a whole drive')
    expect(refused('/people/me')).toContain('home folder')
    expect(refused('/people')).toContain('home folder')
    expect(refused('/people/me/.claude')).toContain('settings and keys')
    expect(refused('/people/me/.claude/projects/x')).toContain('settings and keys')
    expect(refused('/people/me/AppData/Local/Temp')).toContain('AppData')
    expect(refused('/Windows/System32')).toContain('Windows')
    expect(refused('/Program Files/App')).toContain('programs')
    expect(refused('/Program Files (x86)')).toContain('programs')
    expect(refused('/people/me/Documents/game')).toBeNull()
    expect(refused('/work/game')).toBeNull()
  })

  test.skipIf(process.platform !== 'win32')('on this computer too, and never a share', async () => {
    expect(folderRefusal(homedir().toUpperCase())).toContain('home folder')
    await expect(checkFolder('\\\\server\\share\\art')).rejects.toThrow('another computer')
    await expect(checkFolder(tmpdir())).rejects.toThrow('AppData')
  })

  test('a link counts as where it leads', async () => {
    const system = await places()
    const base = await folder()
    const toHome = await link(system.home, join(base, 'home'))
    await expect(checkFolder(toHome, system)).rejects.toThrow('home folder')
    await expect(checkFolder(join(base, 'gone'), system)).rejects.toThrow('not there')
    await writeFile(join(base, 'file.txt'), '')
    await expect(checkFolder(join(base, 'file.txt'), system)).rejects.toThrow('not a folder')
    expect(await checkFolder(base, system)).toBe(base)
  })
})

test.skipIf(process.platform !== 'win32')('another computer is never looked at', async () => {
  for (const share of [
    '\\\\pc.invalid\\art',
    '//pc.invalid/art',
    '/\\pc.invalid/art',
    '\\/pc.invalid/art'
  ])
    await expect(checkFolder(share), share).rejects.toThrow('it is on another computer')
})

describe('a session’s folders', () => {
  test('are the designs folders, the project it was started in, and the chosen ones', async () => {
    const system = await places()
    const [designs, project, art] = [await folder(), await folder(), await folder()]
    let more: string[] = []
    const folders = sessionFolders(
      [designs],
      {
        project: true,
        more: () => more,
        howToAdd: 'The owner adds one in config.json.',
        places: system
      },
      project
    )
    expect(await folders()).toMatchObject({ folders: [designs, project] })
    // A change of the list counts from the next call.
    more = [art, system.home]
    const now = await folders()
    expect(now.folders).toEqual([designs, project, art])
    expect(now.hint).toContain(`The chosen folder "${system.home}" is not used`)

    const file = join(art, 'icon.png')
    expect((await resolveSafePath(file, now)).realPath).toBe(file)
    const outside = resolve(designs, '../elsewhere/icon.png')
    const refusal = await resolveSafePath(outside, now).catch(String)
    expect(refusal).toContain('outside the allowed roots')
    for (const part of [outside, designs, project, art, 'The owner adds one in config.json.']) {
      expect(refusal).toContain(part)
    }
  })

  test('keep the rest while the chosen list cannot be read, and say why', async () => {
    const designs = await folder()
    const more = () => {
      throw new Error('config.json is cut short')
    }
    const { folders, hint } = await sessionFolders([designs], { more })()
    expect(folders).toEqual([designs])
    expect(hint).toContain('could not be read: config.json is cut short')
  })

  test('leave out a project that cannot be one, and say so', async () => {
    const designs = await folder()
    const { folders, hint } = await sessionFolders([designs], { project: true }, homedir())()
    expect(folders).toEqual([designs])
    expect(hint).toContain('it is the whole home folder')
    // A server whose owner did not turn this on ignores what a client says.
    const project = await folder()
    const off = await sessionFolders([designs], { places: await places() }, project)()
    expect(off.folders).toEqual([designs])
  })

  test('keep the app’s own folder shut, but not the designs in it', async () => {
    const project = await folder()
    const app = join(project, 'app')
    const designs = join(app, 'designs')
    await mkdir(designs, { recursive: true })
    const chosen = { project: true, closed: [app], places: await places() }
    const own = await sessionFolders([designs], chosen, app)()
    expect(own).toMatchObject({ folders: [designs], hint: expect.stringContaining('own folder') })
    const reach = await sessionFolders([designs], chosen, project)()
    await expect(resolveSafePath(join(app, 'data/a.svg'), reach)).rejects.toThrow('own folder')
    expect((await resolveSafePath(join(designs, 'a.svg'), reach)).realPath).toBe(
      join(designs, 'a.svg')
    )
  })

  test('a link inside one that leads out is refused where it leads', async () => {
    const [designs, project, other] = [await folder(), await folder(), await folder()]
    const out = await link(other, join(project, 'out'))
    const chosen = { project: true, places: await places() }
    const reach = await sessionFolders([designs], chosen, project)()
    await expect(resolveSafePath(join(out, 'a.png'), reach)).rejects.toThrow(
      'outside the allowed roots'
    )
  })
})

describe('files no design tool opens', () => {
  const root = resolve('/work/game')
  const reach = (path: string) => () => assertReachable(join(root, path), { folders: [root] })

  test('hidden ones and keys, wherever they are', () => {
    for (const path of [
      '.env',
      '.env.local',
      '.env.png',
      'env',
      'env.txt',
      'env.png.txt',
      'env.local.png',
      'prod.env',
      '.git/config',
      'web/.claude/settings.json',
      'cert.pem',
      'server.key',
      'id_rsa',
      'token.txt',
      'access_token.json',
      'api-key.txt',
      'credentials.json',
      'secrets.json',
      'login.token'
    ]) {
      expect(reach(path), path).toThrow('is not opened')
    }
    for (const path of [
      'design-tokens.json',
      'keyboard.svg',
      'art/key.png',
      'environment.png',
      // The picture of a layer called "env".
      'env.png',
      'art/Env.svg'
    ]) {
      expect(reach(path), path).not.toThrow()
    }
  })

  test.skipIf(process.platform !== 'win32')('nor what Windows takes for something else', () => {
    // Put together by hand, as `join` tidies some of these.
    const windows = (path: string) => () => assertReachable(`${root}\\${path}`, { folders: [root] })
    for (const path of ['a.png:hidden', 'nul', 'con.png', 'a.png.', 'art \\a.png']) {
      expect(windows(path), path).toThrow('is not opened')
    }
  })

  test('a folder is no other that starts with its name', () => {
    expect(isWithin(resolve('/work/game-two'), root)).toBe(false)
    expect(isWithin(join(root, 'a'), root)).toBe(true)
  })
})
